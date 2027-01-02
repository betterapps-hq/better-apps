//! A release adds capacity without redistributing existing partitions on every join.
//! Pair a departing owner with an idle replacement, preserving all unrelated terms.
use std::collections::{BTreeMap, BTreeSet};

use crate::wire::{Fail, Result};
use sqlx::{Any, Row, Transaction, query};

type Releases = BTreeMap<String, String>;

#[derive(Debug, PartialEq)]
enum Change {
    Balance,
    Replace(Vec<(String, String)>),
}

fn placement(owners: &BTreeSet<String>, live: &Releases, accepting: Option<&str>) -> Change {
    let mut groups = BTreeMap::new();
    for release in live.values() {
        *groups.entry(release).or_insert(0usize) += 1;
    }
    // A larger single revision is a real scale-out. Overlap alone is not.
    if groups.values().any(|&size| size > owners.len()) || live.len() < owners.len() {
        return Change::Balance;
    }
    let mut spare = live.keys().filter(|id| !owners.contains(*id));
    let mut pairs = Vec::new();
    for id in owners.iter().filter(|id| !live.contains_key(*id)) {
        let Some(next) = spare.next() else {
            return Change::Balance;
        };
        pairs.push((id.clone(), next.clone()));
    }
    // A gateway that has actually received an admitted connection can take one
    // owner's share ahead of SIGTERM. Never move the entire fleet onto a new task.
    if let Some(id) = accepting
        && let Some(revision) = live.get(id)
        && groups.get(revision) == Some(&owners.len())
        && !owners.contains(id)
        && !pairs.iter().any(|(_, next)| next == id)
        && let Some(old) = owners
            .iter()
            .find(|owner| live.get(*owner).is_some_and(|r| Some(r) != live.get(id)))
    {
        pairs.push((old.clone(), id.to_owned()));
    }
    Change::Replace(pairs)
}

pub(super) async fn transfer(
    tx: &mut Transaction<'_, Any>,
    live: &Releases,
    accepting: Option<&str>,
) -> Result<bool> {
    let owners = query("SELECT DISTINCT owner FROM ba_slot")
        .fetch_all(&mut **tx)
        .await?
        .into_iter()
        .map(|r| r.get(0))
        .collect();
    let Change::Replace(pairs) = placement(&owners, live, accepting) else {
        return Ok(false);
    };
    for (old, new) in pairs {
        let moved = query("UPDATE ba_slot SET owner=$1,term=term+1 WHERE owner=$2")
            .bind(new)
            .bind(old)
            .execute(&mut **tx)
            .await?;
        if moved.rows_affected() == 0 {
            return Err(Fail::Conflict);
        }
    }
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fleet(size: usize) -> (BTreeSet<String>, Releases) {
        let members: Releases = (0..size).map(|i| (format!("old{i}"), "a".into())).collect();
        (members.keys().cloned().collect(), members)
    }
    #[test]
    fn partial_release_waits_for_departures_and_preserves_unrelated_owners() {
        let (owners, mut live) = fleet(4);
        live.insert("new1".into(), "b".into());
        live.insert("new2".into(), "b".into());
        assert_eq!(placement(&owners, &live, None), Change::Replace(vec![]));
        assert_eq!(
            placement(&owners, &live, Some("new1")),
            Change::Replace(vec![])
        );
        live.remove("old1");
        live.remove("old3");
        assert_eq!(
            placement(&owners, &live, None),
            Change::Replace(vec![
                ("old1".into(), "new1".into()),
                ("old3".into(), "new2".into())
            ])
        );
    }
    #[test]
    fn standby_waits_for_traffic_and_rollback_keeps_the_old_owner() {
        let (owners, mut live) = fleet(1);
        live.insert("new".into(), "b".into());
        assert_eq!(placement(&owners, &live, None), Change::Replace(vec![]));
        assert_eq!(
            placement(&owners, &live, Some("new")),
            Change::Replace(vec![("old0".into(), "new".into())])
        );
        let promoted = BTreeSet::from(["new".to_owned()]);
        live.remove("new");
        assert_eq!(
            placement(&promoted, &live, None),
            Change::Replace(vec![("new".into(), "old0".into())])
        );
        assert_eq!(placement(&owners, &live, None), Change::Replace(vec![]));
    }
    #[tokio::test]
    async fn two_waves_replace_every_partition_once() {
        let url = std::env::var("TEST_DATABASE_URL").unwrap_or_else(|_| "sqlite::memory:".into());
        let store = crate::storage::Store::start(&url).await.unwrap();
        let mut tx = store.pool.begin().await.unwrap();
        query("CREATE TEMP TABLE ba_slot(slot BIGINT PRIMARY KEY,owner TEXT,term BIGINT)")
            .execute(&mut *tx)
            .await
            .unwrap();
        let (_, mut live) = fleet(4);
        for i in 0..16i64 {
            query("INSERT INTO ba_slot(slot, owner, term) VALUES($1,$2,7)")
                .bind(i)
                .bind(format!("old{}", i % 4))
                .execute(&mut *tx)
                .await
                .unwrap();
        }
        for i in [0, 2] {
            live.insert(format!("new{i}"), "b".into());
            live.insert(format!("new{}", i + 1), "b".into());
            assert!(transfer(&mut tx, &live, None).await.unwrap());
            live.remove(&format!("old{i}"));
            live.remove(&format!("old{}", i + 1));
            // A second observer of the same membership must not advance a term again.
            for _ in 0..2 {
                assert!(transfer(&mut tx, &live, None).await.unwrap());
            }
            for row in query("SELECT slot,owner,term FROM ba_slot")
                .fetch_all(&mut *tx)
                .await
                .unwrap()
            {
                let index = row.get::<i64, _>(0) % 4;
                let moved = index < i + 2;
                let prefix = if moved { "new" } else { "old" };
                assert_eq!(row.get::<String, _>(1), format!("{prefix}{index}"));
                assert_eq!(row.get::<i64, _>(2), if moved { 8 } else { 7 });
            }
        }
        tx.rollback().await.unwrap();
    }
    #[test]
    fn normal_scaling_still_balances() {
        let (owners, mut live) = fleet(3);
        live.insert("extra".into(), "a".into());
        assert_eq!(placement(&owners, &live, None), Change::Balance);
        live.remove("old1");
        live.remove("old2");
        assert_eq!(placement(&owners, &live, None), Change::Balance);
    }
}
