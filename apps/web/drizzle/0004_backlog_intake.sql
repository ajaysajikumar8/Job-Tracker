CREATE TABLE `backlog_items` (
	`id` text PRIMARY KEY NOT NULL,
	`source_type` text NOT NULL,
	`source_url` text NOT NULL,
	`content_hash` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`candidate` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `backlog_items_source_url_uq` ON `backlog_items` (`source_url`);--> statement-breakpoint
CREATE INDEX `backlog_items_status_idx` ON `backlog_items` (`status`);--> statement-breakpoint
ALTER TABLE `job_postings` ADD `content_hash` text;--> statement-breakpoint
CREATE INDEX `job_postings_source_url_idx` ON `job_postings` (`source_url`);