CREATE TABLE `milestones` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE `issues` ADD COLUMN `milestone_id` text REFERENCES `milestones`(`id`) ON UPDATE no action ON DELETE set null;--> statement-breakpoint
CREATE INDEX `issues_milestone_idx` ON `issues` (`milestone_id`);--> statement-breakpoint
CREATE TABLE `issue_relations` (
	`issue_id` text NOT NULL,
	`blocked_by_id` text NOT NULL,
	PRIMARY KEY(`issue_id`, `blocked_by_id`),
	FOREIGN KEY (`issue_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`blocked_by_id`) REFERENCES `issues`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `issue_relations_blocked_by_idx` ON `issue_relations` (`blocked_by_id`);
