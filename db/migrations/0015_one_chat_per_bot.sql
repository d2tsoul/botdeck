ALTER TABLE `messages` ADD `original_thread_id` text;--> statement-breakpoint
ALTER TABLE `threads` ADD `merged_into_thread_id` text;
