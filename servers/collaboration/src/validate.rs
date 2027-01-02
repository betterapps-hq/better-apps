//! Preflight untrusted update lengths and content before the allocating Yrs decoder.
use crate::wire::*;
use std::collections::BTreeMap;
pub type Schema = BTreeMap<String, u8>;
pub fn schema(mut bytes: &[u8]) -> Result<Schema> {
    let mut fields = BTreeMap::new();
    while !bytes.is_empty() {
        let mut r = Reader(bytes);
        let size = r.byte()? as usize;
        let name = std::str::from_utf8(r.take(size)?).map_err(|_| Fail::Schema)?;
        let kind = r.byte()?;
        if !(1..=64).contains(&size)
            || !(1..=4).contains(&kind)
            || fields.len() >= 64
            || !name.as_bytes()[0].is_ascii_alphabetic()
            || !name.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
            || fields
                .last_key_value()
                .is_some_and(|(k, _): (&String, &u8)| k.as_str() >= name)
        {
            return Err(Fail::Schema);
        }
        fields.insert(name.to_owned(), kind);
        bytes = r.0;
    }
    Ok(fields)
}
impl<'a> Reader<'a> {
    fn var(&mut self) -> Result<u32> {
        let mut v = 0;
        for bits in (0..=28).step_by(7) {
            let b = self.byte()?;
            if bits == 28 && b > 15 {
                return Err(Fail::Invalid);
            }
            v |= ((b & 127) as u32) << bits;
            if b < 128 {
                return Ok(v);
            }
        }
        Err(Fail::Invalid)
    }
    fn string(&mut self) -> Result<&'a str> {
        let size = self.var()? as usize;
        std::str::from_utf8(self.take(size)?).map_err(|_| Fail::Invalid)
    }
    fn count(&mut self) -> Result<u32> {
        let n = self.var()?;
        if n as usize > self.0.len() || n > 262144 {
            return Err(Fail::Limit);
        }
        Ok(n)
    }
    fn item_id(&mut self) -> Result<()> {
        self.var()?;
        self.var()?;
        Ok(())
    }
    fn value(&mut self, depth: u8) -> Result<()> {
        if depth >= 64 {
            return Err(Fail::Limit);
        }
        match self.byte()? {
            126 | 120 | 121 => {}
            125 => {
                for _ in 0..5 {
                    if self.byte()? < 128 {
                        return Ok(());
                    }
                }
                return Err(Fail::Invalid);
            }
            124 => {
                if !f32::from_be_bytes(self.array()?).is_finite() {
                    return Err(Fail::Invalid);
                }
            }
            123 => {
                let n = f64::from_be_bytes(self.array()?);
                if !n.is_finite() || n.abs() > 9007199254740991.0 {
                    return Err(Fail::Invalid);
                }
            }
            119 => {
                self.string()?;
            }
            tag @ (118 | 117) => {
                for _ in 0..self.count()? {
                    if tag == 118 {
                        self.string()?;
                    }
                    self.value(depth + 1)?;
                }
            }
            _ => return Err(Fail::Invalid),
        };
        Ok(())
    }
}
pub fn vector(bytes: &[u8]) -> Result<()> {
    let mut r = Reader(bytes);
    for _ in 0..r.count()? {
        r.item_id()?;
    }
    if r.0.is_empty() {
        Ok(())
    } else {
        Err(Fail::Invalid)
    }
}
pub fn update(bytes: &[u8], schema: &Schema) -> Result<()> {
    if bytes.len() > MAX {
        return Err(Fail::Limit);
    }
    let mut r = Reader(bytes);
    for _ in 0..r.count()? {
        let count = r.count()?;
        r.var()?;
        let mut clock = r.var()?;
        for _ in 0..count {
            let info = r.byte()?;
            let kind = info & 31;
            let mut root = None;
            let keyed = info & 32 != 0;
            if info == 0 {
                let n = r.var()?;
                clock = clock.checked_add(n).ok_or(Fail::Invalid)?;
                continue;
            }
            if info & 128 != 0 {
                r.item_id()?;
            }
            if info & 64 != 0 {
                r.item_id()?;
            }
            if info & 192 == 0 {
                match r.var()? {
                    1 => {
                        root = Some(*schema.get(r.string()?).ok_or(Fail::Schema)?);
                    }
                    0 => {
                        r.item_id()?;
                    }
                    _ => return Err(Fail::Invalid),
                }
                if keyed {
                    r.string()?;
                }
            }
            if let Some(t) = root
                && ((t == 3) != keyed
                    || !(kind == 1 || matches!((t, kind), (1, 4) | (2, 7) | (3 | 4, 8))))
            {
                return Err(Fail::Schema);
            }
            let n = match kind {
                1 => r.var()?,
                4 => r.string()?.encode_utf16().count() as u32,
                6 => {
                    r.string()?;
                    let value = r.string()?;
                    serde_json::from_str::<serde_json::Value>(value).map_err(|_| Fail::Invalid)?;
                    1
                }
                7 => {
                    match r.var()? {
                        3 => {
                            r.string()?;
                        }
                        6 => {}
                        _ => return Err(Fail::Schema),
                    };
                    1
                }
                8 => {
                    let len = r.count()?;
                    if keyed && len != 1 {
                        return Err(Fail::Invalid);
                    }
                    for _ in 0..len {
                        r.value(0)?;
                    }
                    len
                }
                _ => return Err(Fail::Invalid),
            };
            if n == 0 {
                return Err(Fail::Invalid);
            }
            clock = clock.checked_add(n).ok_or(Fail::Invalid)?;
        }
    }
    for _ in 0..r.count()? {
        r.var()?;
        for _ in 0..r.count()? {
            let start = r.var()?;
            start.checked_add(r.var()?).ok_or(Fail::Invalid)?;
        }
    }
    if r.0.is_empty() {
        Ok(())
    } else {
        Err(Fail::Invalid)
    }
}
