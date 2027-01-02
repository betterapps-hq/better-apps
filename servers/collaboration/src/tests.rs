use crate::{
    document::Document,
    room::{Grant, Policy},
    storage::{Batch, Check, Store},
    wire::*,
};

fn hex(s: &str) -> Vec<u8> {
    (0..s.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&s[i..i + 2], 16).unwrap())
        .collect()
}
fn sample(name: &str) -> Vec<u8> {
    let fixture: serde_json::Value =
        serde_json::from_str(include_str!("../tests/paragraph.json")).unwrap();
    hex(fixture[name].as_str().unwrap())
}

#[test]
fn yjs_messages_use_the_same_envelopes() {
    let generation = [0x11; 16];
    for (name, tag, tail) in [
        ("change", CHANGE, sample("ada")),
        ("saved", SAVED, 2i64.to_le_bytes().to_vec()),
    ] {
        let p = packet(tag, &[&[0x22; 16], &1i64.to_le_bytes(), &tail]);
        assert_eq!(&p.frames(generation).next().unwrap()[..], sample(name));
    }
    let decoded = Transfer::default()
        .feed(&sample("change"), generation)
        .unwrap()
        .unwrap();
    assert_eq!(&decoded.body[24..], sample("ada"));
}
#[test]
fn refuse_undeclared_fields_invalid_content_and_unbounded_lengths() {
    use crate::validate::{schema, update};
    let fields = schema(b"\x07content\x02").unwrap();
    for sample in [
        sample("seed"),
        sample("ben"),
        sample("ada"),
        sample("append"),
        sample("remove"),
    ] {
        assert!(update(&sample, &fields).is_ok());
        assert!(update(&sample[..sample.len() - 1], &fields).is_err());
    }
    for other in [b"\x07content\x01", b"\x07another\x02"] {
        assert_eq!(
            update(&sample("seed"), &schema(other).unwrap()),
            Err(Fail::Schema)
        );
    }
    assert!(update(&[255, 255, 255, 255, 15, 0], &fields).is_err());
    assert!(schema(b"\x01a\x01\x01a\x01").is_err());
}
#[tokio::test]
async fn committed_receipts_survive_checkpoint_and_revocation() {
    let store = Store::start(
        &std::env::var("TEST_DATABASE_URL").unwrap_or_else(|_| "sqlite::memory:".into()),
    )
    .await
    .unwrap();
    let key = token();
    let guard = store.guard(key.clone()).await.unwrap();
    let seed = sample("seed");
    let schema = b"\x07content\x02".to_vec();
    let g = Grant {
        guard: guard.clone(),
        actor: "ada".into(),
        name: "Ada".into(),
        person: "anon".into(),
        tab: "tab".into(),
        presence: 1,
        limits: [0; 4],
        color: None,
        hidden: false,
        observer: false,
        edit: true,
        ttl: 900000,
        seed: seed.into(),
        schema: schema.clone(),
        validate: false,
        validate_metadata: false,
    };
    let policy = Policy::default();
    let mut doc = Document::load(&store, &g, &policy).await.unwrap();
    let open = packet(
        OPEN,
        &[
            &[0],
            &(schema.len() as u16).to_le_bytes(),
            &schema,
            &[0; 16],
            &11u32.to_le_bytes(),
            &[0; 8],
        ],
    );
    let out = doc.open(&store, &g, &open).await.unwrap();
    let writer = &out.message.body[9..25];
    let update = sample("ada");
    let malformed = packet(CHANGE, &[writer, &1i64.to_le_bytes(), &sample("ben")]);
    assert!(matches!(
        doc.change(&store, &g, &malformed, &policy).await,
        Err(Fail::Conflict)
    ));
    assert_eq!(doc.head(), 0);
    let change = packet(CHANGE, &[writer, &1i64.to_le_bytes(), &update]);
    assert!(
        doc.change(&store, &g, &change, &policy)
            .await
            .unwrap()
            .publish
            .is_some()
    );
    let mut reloaded = Document::load(&store, &g, &policy).await.unwrap();
    assert_eq!(reloaded.head(), 1);
    assert!(
        reloaded
            .change(&store, &g, &change, &policy)
            .await
            .unwrap()
            .publish
            .is_none()
    );
    let name = format!("{:032x}", u128::from_be_bytes(writer.try_into().unwrap()));
    let bad = Batch {
        actor: "ada",
        writer: &name,
        sequence: 1,
        bytes: &[5, 1],
    };
    assert!(matches!(
        store.check(&guard, &bad).await,
        Err(Fail::Conflict)
    ));
    let base = reloaded
        .open(
            &store,
            &g,
            &packet(
                OPEN,
                &[
                    &[0],
                    &(schema.len() as u16).to_le_bytes(),
                    &schema,
                    &[0; 28],
                ],
            ),
        )
        .await
        .unwrap();
    store
        .checkpoint(&guard, 1, &schema, &base.message.body[33..])
        .await
        .unwrap();
    assert!(
        store
            .load(&guard, &schema, &[])
            .await
            .unwrap()
            .tail
            .is_empty()
    );
    let original = Batch {
        bytes: &update,
        ..bad
    };
    assert!(matches!(
        store.check(&guard, &original).await,
        Ok(Check::Saved(1))
    ));
    store.fence(&guard, "operation").await.unwrap();
    assert!(store.guard(key.clone()).await.is_err());
    assert!(store.check(&guard, &original).await.is_err());
    store.finish(&guard, "operation", false).await.unwrap();
    let fresh = store.guard(key).await.unwrap();
    assert!(store.active(&guard).await.is_err());
    use sha2::{Digest, Sha256};
    assert_eq!(
        store
            .retire(&fresh, "ada", &name, 1, &Sha256::digest(&update))
            .await
            .unwrap(),
        (1, 1)
    );
    assert!(matches!(
        store.check(&fresh, &original).await,
        Err(Fail::Expired)
    ));
}
