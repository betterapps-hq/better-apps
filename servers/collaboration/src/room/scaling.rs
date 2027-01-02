//! Sample at the ownership refresh interval. The deployment controller reads the decision, never the hot path.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Rules {
    min_replicas: u64,
    max_replicas: u64,
    pub partitions: u64,
    pub refresh_interval_ms: u64,
    connections_per_replica: u64,
    rooms_per_replica: u64,
    edits_per_second: u64,
    deliveries_per_second: u64,
    edit_p95_ms: u64,
    presence_p95_ms: u64,
    scale_out_seconds: u64,
    scale_in_seconds: u64,
    scale_in_percent: u64,
}
impl Default for Rules {
    fn default() -> Self {
        Self {
            min_replicas: 1,
            max_replicas: 16,
            partitions: 256,
            refresh_interval_ms: 500,
            connections_per_replica: 10000,
            rooms_per_replica: 4000,
            edits_per_second: 500,
            deliveries_per_second: 50000,
            edit_p95_ms: 30,
            presence_p95_ms: 5,
            scale_out_seconds: 10,
            scale_in_seconds: 300,
            scale_in_percent: 60,
        }
    }
}
impl Rules {
    pub fn parse(s: &str) -> std::result::Result<Self, String> {
        let r: Self =
            serde_json::from_str(s).map_err(|e| format!("Invalid COLLAB_SCALING JSON. {e}"))?;
        if !matches!(r.refresh_interval_ms, 500 | 1000) {
            return Err("Set refreshIntervalMs to 500 or 1000".into());
        }
        if r.min_replicas == 0
            || r.min_replicas > r.max_replicas
            || r.max_replicas > r.partitions
            || r.partitions > 65536
        {
            return Err("Set 1 ≤ minReplicas ≤ maxReplicas ≤ partitions ≤ 65536".into());
        }
        if !(1..100).contains(&r.scale_in_percent)
            || r.scale_out_seconds == 0
            || r.scale_in_seconds <= r.scale_out_seconds
        {
            return Err("Set scaleInPercent between 1 and 99 and scaleInSeconds above a positive scaleOutSeconds".into());
        }
        if [
            r.connections_per_replica,
            r.rooms_per_replica,
            r.edits_per_second,
            r.deliveries_per_second,
            r.edit_p95_ms,
            r.presence_p95_ms,
        ]
        .contains(&0)
        {
            return Err("Use positive capacity and latency targets in COLLAB_SCALING".into());
        }
        Ok(r)
    }
}
#[derive(Default)]
pub(crate) struct Counter(AtomicU64);
impl Counter {
    pub fn enter(&self) -> Activity<'_> {
        self.0.fetch_add(1, Relaxed);
        Activity(&self.0)
    }
}
pub(crate) struct Activity<'a>(&'a AtomicU64);
impl Drop for Activity<'_> {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Relaxed);
    }
}

#[derive(Default)]
struct Latency {
    on_time: AtomicU64,
    late: AtomicU64,
}
impl Latency {
    fn record(&self, d: Duration, ms: u64) {
        if d > Duration::from_millis(ms) {
            self.late.fetch_add(1, Relaxed);
        } else {
            self.on_time.fetch_add(1, Relaxed);
        }
    }
    fn sample(&self) -> Window {
        let late = self.late.swap(0, Relaxed);
        Window {
            total: self.on_time.swap(0, Relaxed) + late,
            late,
        }
    }
}
pub(crate) struct Metrics {
    pub rules: Rules,
    pub sockets: Counter,
    pub rooms: AtomicU64,
    pub deliveries: AtomicU64,
    edits: Latency,
    presence: Latency,
}
impl Metrics {
    pub fn new(rules: Rules) -> Self {
        Self {
            rules,
            sockets: Counter::default(),
            rooms: AtomicU64::new(0),
            deliveries: AtomicU64::new(0),
            edits: Latency::default(),
            presence: Latency::default(),
        }
    }
    pub fn edit(&self, d: Duration) {
        self.edits.record(d, self.rules.edit_p95_ms)
    }
    pub fn presence(&self, d: Duration) {
        self.presence.record(d, self.rules.presence_p95_ms)
    }
    pub fn sample(&self, d: Duration) -> Sample {
        let rate = |n: u64| (n as f64 / d.as_secs_f64().max(0.001)).round() as u64;
        let edits = self.edits.sample();
        Sample {
            address: None,
            release: None,
            promoted: false,
            connections: self.sockets.0.load(Relaxed),
            rooms: self.rooms.load(Relaxed),
            edits_per_second: rate(edits.total),
            deliveries_per_second: rate(self.deliveries.swap(0, Relaxed)),
            edits,
            presence: self.presence.sample(),
        }
    }
}
#[derive(Serialize, Deserialize, Default)]
struct Window {
    total: u64,
    late: u64,
}
impl Window {
    fn missed(&self) -> bool {
        self.late.saturating_mul(20) > self.total
    }
}
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Sample {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub address: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub release: Option<String>,
    #[serde(default)]
    pub promoted: bool,
    connections: u64,
    rooms: u64,
    edits_per_second: u64,
    deliveries_per_second: u64,
    edits: Window,
    presence: Window,
}
#[derive(Default)]
pub(super) struct Controller {
    since: Option<(u64, bool, Instant)>,
    pub report: Value,
}
impl Controller {
    pub fn observe(&mut self, r: &Rules, samples: &[Sample], now: Instant) {
        let n = samples.len() as u64;
        let mut reasons = vec![];
        let mut required = r.min_replicas;
        let mut quiet = true;
        let mut capacity = |name, limit: u64, read: fn(&Sample) -> u64| {
            let total = samples.iter().map(read).sum::<u64>();
            if samples.iter().any(|s| read(s) > limit) {
                reasons.push(name);
            }
            required = required.max(total.div_ceil(limit));
            // Leave headroom after removing one host, including when load is uneven.
            let target = (limit as u128 * r.scale_in_percent as u128) / 100;
            quiet &= total as u128 <= target * n.saturating_sub(1) as u128
                && samples.iter().all(|s| read(s) as u128 <= target);
        };
        capacity("connections", r.connections_per_replica, |s| s.connections);
        capacity("rooms", r.rooms_per_replica, |s| s.rooms);
        capacity("edits", r.edits_per_second, |s| s.edits_per_second);
        capacity("deliveries", r.deliveries_per_second, |s| {
            s.deliveries_per_second
        });
        if samples.iter().any(|s| s.edits.missed()) {
            reasons.push("editP95Ms")
        }
        if samples.iter().any(|s| s.presence.missed()) {
            reasons.push("presenceP95Ms")
        }
        let out = !reasons.is_empty();
        let mut desired = n;
        let mut elapsed = 0;
        if out || quiet && n > r.min_replicas {
            let previous = self
                .since
                .filter(|&(count, direction, _)| count == n && direction == out);
            let start = previous.map_or(now, |(_, _, start)| start);
            self.since = Some((n, out, start));
            elapsed = now.duration_since(start).as_secs();
            if out && elapsed >= r.scale_out_seconds {
                desired = required.max(n + 1).min(r.max_replicas).max(n);
            } else if !out && elapsed >= r.scale_in_seconds {
                desired = n - 1;
            }
        } else {
            self.since = None
        }
        self.report = json!({"rules":r,"currentReplicas":n,"desiredReplicas":desired.max(r.min_replicas),
            "atLimit":out && n>=r.max_replicas,"pressure":reasons,"sustainedSeconds":elapsed,"samples":samples});
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_unsafe_or_misspelled_rules() {
        for bad in [
            r#"{"maxReplicas":0}"#,
            r#"{"editP95Ms":0}"#,
            r#"{"scaleInSeconds":5}"#,
            r#"{"typo":4}"#,
            r#"{"refreshIntervalMs":0}"#,
            r#"{"refreshIntervalMs":10000}"#,
        ] {
            assert!(Rules::parse(bad).is_err());
        }
    }
    #[test]
    fn refresh_interval_keeps_rates_in_seconds() {
        for (config, ms) in [("{}", 500), (r#"{"refreshIntervalMs":1000}"#, 1000)] {
            let m = Metrics::new(Rules::parse(config).unwrap());
            assert_eq!(m.rules.refresh_interval_ms, ms);
            for _ in 0..ms / 100 {
                m.edit(Duration::from_millis(1));
            }
            assert_eq!(m.sample(Duration::from_millis(ms)).edits_per_second, 10);
        }
    }
    #[test]
    fn latency_and_capacity_drive_separate_windows() {
        let r=Rules::parse(r#"{"connectionsPerReplica":10,"maxReplicas":3,"scaleOutSeconds":2,"scaleInSeconds":5,"editP95Ms":12}"#).unwrap();
        let metrics = Metrics::new(r);
        for i in 0..20 {
            metrics.edit(Duration::from_millis(if i == 0 { 13 } else { 12 }));
        }
        let mut samples = [metrics.sample(Duration::from_secs(1)), Sample::default()];
        let mut c = Controller::default();
        let t = Instant::now();
        let mut step = |s: &[Sample], secs| {
            c.observe(&metrics.rules, s, t + Duration::from_secs(secs));
            c.report["desiredReplicas"].as_u64().unwrap()
        };
        assert_eq!(step(&samples, 0), 2);
        samples[0].edits.late = 2;
        assert_eq!(step(&samples, 1), 2);
        assert_eq!(step(&samples, 3), 3);
        samples[0].edits.late = 0;
        assert_eq!(step(&samples, 4), 2);
        samples[1].connections = 7;
        assert_eq!(step(&samples, 9), 2);
        samples[1].connections = 2;
        assert_eq!(step(&samples, 10), 2);
        assert_eq!(step(&samples, 15), 1);
        samples[0].connections = 60;
        assert_eq!(step(&samples, 16), 2);
        assert_eq!(step(&samples, 18), 3);
    }
}
