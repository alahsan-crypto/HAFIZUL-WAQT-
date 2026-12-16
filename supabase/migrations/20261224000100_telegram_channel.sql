-- AL AHSAN NAMAZ Telegram bot, step 1: Telegram becomes one more delivery channel of the
-- existing queue (notification_jobs / notification_logs). Kept in its own file because a new
-- enum value cannot be used in the same transaction that adds it. Safe to run again.
alter type public.notification_channel add value if not exists 'telegram';
