{{header}}
-- ============================================
-- 审计归档的 pg_cron 调度（@aiao/supabase-sql audit-archive-cron 模板）
-- ============================================
-- 以迁移所有者在装了 pg_cron 的库上执行（Supabase：Database → Extensions 打开 pg_cron，或下面的 CREATE EXTENSION）。
-- 每次调度调用一次 {{archive_function}}()，至多移动一批；积压由之后的调度继续移，每次都是一个短事务。
-- cron.schedule() 按作业名覆盖已有的同名作业，重复执行只留一个作业。
-- {{#create_extension}}
CREATE EXTENSION IF NOT EXISTS pg_cron;
-- {{/create_extension}}
SELECT cron.schedule({{job_name}}, {{schedule}}, {{command}});
