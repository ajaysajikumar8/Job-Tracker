CREATE TABLE `revision_log` (
	`id` text PRIMARY KEY NOT NULL,
	`root_node_id` text NOT NULL,
	`entries` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`undone_at` integer,
	FOREIGN KEY (`root_node_id`) REFERENCES `syllabus_nodes`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `syllabus_nodes` (
	`id` text PRIMARY KEY NOT NULL,
	`parent_id` text,
	`position` integer DEFAULT 0 NOT NULL,
	`title` text NOT NULL,
	`notes` text,
	`done` integer DEFAULT false NOT NULL,
	`revision_count` integer DEFAULT 0 NOT NULL,
	`due_on` text,
	`template_key` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`parent_id`) REFERENCES `syllabus_nodes`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "syllabus_nodes_no_self_parent" CHECK("syllabus_nodes"."parent_id" <> "syllabus_nodes"."id")
);
--> statement-breakpoint
CREATE INDEX `syllabus_nodes_parent_position_idx` ON `syllabus_nodes` (`parent_id`,`position`);--> statement-breakpoint
ALTER TABLE `job_postings` ADD `syllabus_root_id` text REFERENCES syllabus_nodes(id) ON DELETE set null;