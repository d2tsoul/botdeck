ALTER TABLE `memories` ADD `source_message_id` text REFERENCES messages(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `memories` ADD `origin` text DEFAULT 'bot' NOT NULL;