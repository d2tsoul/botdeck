CREATE VIRTUAL TABLE IF NOT EXISTS `messages_fts` USING fts5(
	message_id UNINDEXED,
	body,
	tokenize='unicode61 remove_diacritics 2'
);
--> statement-breakpoint
INSERT INTO `messages_fts` (`message_id`, `body`)
SELECT `m`.`id`, `m`.`body`
FROM (
	SELECT
		`messages`.`id`,
		(
			SELECT group_concat(json_extract(`p`.`value`, '$.text'), ' ')
			FROM json_each(`messages`.`parts`) AS `p`
			WHERE json_extract(`p`.`value`, '$.type') = 'text'
				AND json_extract(`p`.`value`, '$.text') IS NOT NULL
		) AS `body`
	FROM `messages`
	WHERE `messages`.`role` IN ('user', 'assistant')
) AS `m`
WHERE `m`.`body` IS NOT NULL AND length(trim(`m`.`body`)) > 0;
--> statement-breakpoint
CREATE TRIGGER `messages_fts_ai` AFTER INSERT ON `messages`
WHEN NEW.`role` IN ('user', 'assistant')
BEGIN
	INSERT INTO `messages_fts` (`message_id`, `body`)
	SELECT NEW.`id`, `extracted`.`body`
	FROM (
		SELECT group_concat(json_extract(`p`.`value`, '$.text'), ' ') AS `body`
		FROM json_each(NEW.`parts`) AS `p`
		WHERE json_extract(`p`.`value`, '$.type') = 'text'
			AND json_extract(`p`.`value`, '$.text') IS NOT NULL
	) AS `extracted`
	WHERE `extracted`.`body` IS NOT NULL AND length(trim(`extracted`.`body`)) > 0;
END;
--> statement-breakpoint
CREATE TRIGGER `messages_fts_ad` AFTER DELETE ON `messages`
BEGIN
	DELETE FROM `messages_fts` WHERE `message_id` = OLD.`id`;
END;
--> statement-breakpoint
CREATE TRIGGER `messages_fts_au` AFTER UPDATE OF `parts`, `role` ON `messages`
BEGIN
	DELETE FROM `messages_fts` WHERE `message_id` = OLD.`id`;
	INSERT INTO `messages_fts` (`message_id`, `body`)
	SELECT NEW.`id`, `extracted`.`body`
	FROM (
		SELECT group_concat(json_extract(`p`.`value`, '$.text'), ' ') AS `body`
		FROM json_each(NEW.`parts`) AS `p`
		WHERE json_extract(`p`.`value`, '$.type') = 'text'
			AND json_extract(`p`.`value`, '$.text') IS NOT NULL
	) AS `extracted`
	WHERE NEW.`role` IN ('user', 'assistant')
		AND `extracted`.`body` IS NOT NULL
		AND length(trim(`extracted`.`body`)) > 0;
END;
