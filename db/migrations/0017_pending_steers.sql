CREATE TABLE `pending_steers` (
	`id` text PRIMARY KEY NOT NULL,
	`thread_id` text NOT NULL,
	`text` text NOT NULL,
	`images` text,
	`agent_id` text NOT NULL,
	`model` text,
	`effort` text,
	`read_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`thread_id`) REFERENCES `threads`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `pending_steers_thread_idx` ON `pending_steers` (`thread_id`,`created_at`);