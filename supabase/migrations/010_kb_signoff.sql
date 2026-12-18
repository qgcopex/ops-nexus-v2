-- SOP / KB: readers acknowledge with typed name + drawn signature; optionally only named people must sign.
alter table kb_reads add column if not exists signed_name text;
alter table kb_reads add column if not exists signature text;          -- PNG data URL
alter table kb_reads add column if not exists ack_text text;           -- the statement they agreed to
alter table kb_reads add constraint kb_reads_signed check (signature is not null and signed_name is not null) not valid;
alter table kb_articles add column if not exists ack_for uuid[];       -- null = everyone the article is for
