-- OPS Nexus v2: QBR generator becomes the BR generator (weekly, monthly or quarterly business reviews).
alter table qbr_reports add column if not exists cadence text not null default 'qbr' check (cadence in ('wbr','mbr','qbr'));
update tools set label = 'BR generator' where key = 'qbr';
