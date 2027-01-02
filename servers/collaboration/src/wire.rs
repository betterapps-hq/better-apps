use axum::body::Bytes;
use std::time::{Duration, Instant};

pub const MAX: usize = 8 * 1024 * 1024;
pub const FRAME: usize = 65536;
pub const OPEN: u8 = 0x40;
pub const BASE: u8 = 0x41;
pub const CHANGE: u8 = 0x42;
pub const APPLIED: u8 = 0x43;
pub const SAVED: u8 = 0x44;
pub const FAULT: u8 = 0x45;
pub const RETIRE: u8 = 0x46;
pub const RETIRED: u8 = 0x47;
pub const HEAD: u8 = 0x48;
pub type Id = [u8; 16];
pub fn token() -> String {
    format!("{:032x}", rand::random::<u128>())
}
pub fn parse_id(value: &str) -> Result<Id> {
    if value.len() != 32 {
        return Err(Fail::Invalid);
    }
    Ok(u128::from_str_radix(value, 16)
        .map_err(|_| Fail::Invalid)?
        .to_be_bytes())
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Fail {
    Denied = 1,
    Deleted = 2,
    Generation = 3,
    Schema = 4,
    Invalid = 5,
    Limit = 6,
    Conflict = 7,
    Expired = 8,
    Unavailable = 9,
    Repair = 10,
}
pub type Result<T> = std::result::Result<T, Fail>;
impl From<sqlx::Error> for Fail {
    fn from(_: sqlx::Error) -> Self {
        Fail::Unavailable
    }
}
pub struct Reader<'a>(pub &'a [u8]);
impl<'a> Reader<'a> {
    pub fn take(&mut self, n: usize) -> Result<&'a [u8]> {
        let (a, b) = self.0.split_at_checked(n).ok_or(Fail::Invalid)?;
        self.0 = b;
        Ok(a)
    }
    pub fn array<const N: usize>(&mut self) -> Result<[u8; N]> {
        self.take(N)?.try_into().map_err(|_| Fail::Invalid)
    }
    pub fn byte(&mut self) -> Result<u8> {
        Ok(self.take(1)?[0])
    }
    pub fn number(&mut self) -> Result<u32> {
        Ok(u32::from_le_bytes(self.array()?))
    }
    pub fn counter(&mut self) -> Result<i64> {
        let n = i64::from_le_bytes(self.array()?);
        if n < 0 { Err(Fail::Invalid) } else { Ok(n) }
    }
}
pub struct Packet {
    pub tag: u8,
    pub body: Vec<u8>,
}
impl Packet {
    pub fn seq(&self) -> i64 {
        if matches!(self.tag, CHANGE | RETIRE) && self.body.len() >= 24 {
            Reader(&self.body[16..]).counter().unwrap_or(0)
        } else {
            0
        }
    }
    pub fn fault(&self, error: Fail) -> Self {
        packet(
            FAULT,
            &[&[self.tag, error as u8], &self.seq().to_le_bytes()],
        )
    }
    pub fn frames(&self, generation: Id) -> impl Iterator<Item = Bytes> + '_ {
        self.body
            .chunks(FRAME - 25)
            .enumerate()
            .map(move |(i, chunk)| {
                let mut buf = Vec::with_capacity(25 + chunk.len());
                buf.push(self.tag);
                buf.extend(generation);
                buf.extend(((i * (FRAME - 25)) as u32).to_le_bytes());
                buf.extend((self.body.len() as u32).to_le_bytes());
                buf.extend_from_slice(chunk);
                Bytes::from(buf)
            })
    }
}
pub fn packet(tag: u8, parts: &[&[u8]]) -> Packet {
    Packet {
        tag,
        body: parts.concat(),
    }
}
#[derive(Default)]
pub struct Transfer {
    tag: u8,
    total: usize,
    data: Vec<u8>,
    start: Option<Instant>,
}
impl Transfer {
    pub fn expired(&self) -> bool {
        self.start
            .is_some_and(|t| t.elapsed() > Duration::from_secs(30))
    }
    pub fn feed(&mut self, frame: &[u8], generation: Id) -> Result<Option<Packet>> {
        let mut input = Reader(frame);
        let tag = input.byte()?;
        let id: Id = input.array()?;
        if id != generation {
            return Err(Fail::Generation);
        }
        let offset = input.number()? as usize;
        let total = input.number()? as usize;
        let max = match tag {
            OPEN => MAX + 4255,
            CHANGE => MAX + 24,
            RETIRE => 56,
            _ => return Err(Fail::Invalid),
        };
        if total > max
            || total == 0
            || frame.len() > FRAME
            || input.0.is_empty()
            || offset != self.data.len()
            || offset + input.0.len() > total
            || self.expired()
        {
            return Err(Fail::Invalid);
        }
        if offset == 0 {
            self.start = Some(Instant::now());
            self.tag = tag;
            self.total = total;
        }
        if self.tag != tag || self.total != total {
            return Err(Fail::Invalid);
        }
        self.data.extend_from_slice(input.0);
        if self.data.len() == total {
            self.start = None;
            return Ok(Some(Packet {
                tag,
                body: std::mem::take(&mut self.data),
            }));
        }
        if frame.len() != FRAME {
            return Err(Fail::Invalid);
        }
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn chunk_boundaries() {
        let g = [7; 16];
        let p = packet(CHANGE, &[&vec![8; MAX + 24]]);
        let frames = p.frames(g).collect::<Vec<_>>();
        let mut t = Transfer::default();
        for f in frames.iter().take(frames.len() - 1) {
            assert!(t.feed(f, g).unwrap().is_none())
        }
        assert_eq!(
            t.feed(frames.last().unwrap(), g).unwrap().unwrap().body,
            p.body
        );
        for bad in [&frames[0][..26], &frames[1], &frames[0][..12]] {
            assert!(Transfer::default().feed(bad, g).is_err())
        }
        assert!(Transfer::default().feed(&frames[0], [6; 16]).is_err());
    }
}
