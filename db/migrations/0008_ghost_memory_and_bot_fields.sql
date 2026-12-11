ALTER TABLE `agents` ADD `voice` text DEFAULT 'Female · English' NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `avatar_url` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `keep_on_desktop` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE TABLE `__new_memories` (
	`id` text PRIMARY KEY NOT NULL,
	`agent_id` text,
	`scope` text DEFAULT 'bot' NOT NULL,
	`content` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`agent_id`) REFERENCES `agents`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_memories`(`id`, `agent_id`, `scope`, `content`, `created_at`) SELECT `id`, `agent_id`, 'bot', `content`, `created_at` FROM `memories`;--> statement-breakpoint
DROP TABLE `memories`;--> statement-breakpoint
ALTER TABLE `__new_memories` RENAME TO `memories`;--> statement-breakpoint
CREATE INDEX `memories_agent_idx` ON `memories` (`agent_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `memories_scope_idx` ON `memories` (`scope`,`created_at`);
