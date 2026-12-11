ALTER TABLE `threads` ADD `archived_at` integer;--> statement-breakpoint
UPDATE `agents` SET `model` = 'harness:agy/gemini-4-neon-medium' WHERE `model` = 'harness:agy/gemini-4-neon-high';
