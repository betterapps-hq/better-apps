-- Hold the admission fence until all three records and the writer sequence commit.
-- A failed precondition produces no rows and therefore no writes.
WITH guard AS MATERIALIZED (
    SELECT g FROM ba_guard
    WHERE k=$1 AND g=$2 AND epoch=$3 AND phase=0
      AND ($12::bigint=-1 OR EXISTS (
         SELECT 1 FROM ba_slot s JOIN ba_host h ON h.id=s.owner
         WHERE s.slot=$12 AND s.owner=$13 AND s.term=$14
         AND h.expires>floor(extract(epoch from clock_timestamp())*1000)::bigint
         FOR SHARE OF s
      )) FOR UPDATE
), permitted AS MATERIALIZED (
    SELECT doc.g
    FROM guard
      JOIN ba_doc AS doc ON doc.g=guard.g
      JOIN ba_writer AS writer ON writer.g=doc.g
    WHERE doc.head=$4 AND writer.w=$5 AND writer.actor=$6 AND writer.seq=$7
      AND writer.expires>floor(extract(epoch from clock_timestamp())*1000)::bigint
    FOR UPDATE OF doc,writer
), advanced AS (
    UPDATE ba_doc SET head=head+1 WHERE g IN (SELECT g FROM permitted)
    RETURNING g,head
), logged AS (
    INSERT INTO ba_change(g,rev,delta,checksum)
    SELECT g,head,$8,$9 FROM advanced RETURNING g,rev
), moved AS (
    UPDATE ba_writer AS w SET seq=w.seq+1 FROM logged
    WHERE w.g=logged.g AND w.w=$5 RETURNING w.g,logged.rev
)
INSERT INTO ba_receipt(g,w,seq,actor,rev,digest,created)
SELECT g,$5,$7,$6,rev,$10,$11 FROM moved RETURNING rev
