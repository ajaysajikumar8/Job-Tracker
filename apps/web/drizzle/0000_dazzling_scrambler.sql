CREATE TABLE `applications` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`lifecycle_stage` text NOT NULL,
	`rejection_reason` text,
	`post_mortem_notes` text,
	`last_contact_at` integer,
	`next_action_due` text,
	`recruiter_name` text,
	`recruiter_contact` text,
	`eligibility_status` text DEFAULT 'not_evaluated' NOT NULL,
	`ineligibility_reason` text,
	`eligibility_result` text,
	`eligibility_evaluated_at` integer,
	`engine_version` integer,
	`eligibility_override` text,
	`eligibility_override_note` text,
	`fit_score` real,
	`fit_provider` text,
	`fit_model` text,
	`fit_prompt_version` text,
	`fit_generated_at` integer,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `job_postings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `applications_job_id_uq` ON `applications` (`job_id`);--> statement-breakpoint
CREATE INDEX `applications_lifecycle_stage_idx` ON `applications` (`lifecycle_stage`);--> statement-breakpoint
CREATE TABLE `job_posting_history` (
	`id` text PRIMARY KEY NOT NULL,
	`job_id` text NOT NULL,
	`field` text NOT NULL,
	`old_value` text,
	`new_value` text,
	`changed_at` integer NOT NULL,
	FOREIGN KEY (`job_id`) REFERENCES `job_postings`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `job_posting_history_job_changed_idx` ON `job_posting_history` (`job_id`,`changed_at`);--> statement-breakpoint
CREATE TABLE `job_postings` (
	`id` text PRIMARY KEY NOT NULL,
	`source_type` text NOT NULL,
	`source_url` text,
	`reposted_from_job_id` text,
	`sector_type` text NOT NULL,
	`organization` text NOT NULL,
	`title` text NOT NULL,
	`work_model` text,
	`vacancies` integer,
	`deadline_on` text,
	`deadline_time` text,
	`other_dates` text,
	`description_text` text,
	`eligibility_criteria` text,
	`criteria_note` text,
	`extracted_skills` text,
	`skills_provider` text,
	`skills_model` text,
	`skills_prompt_version` text,
	`skills_generated_at` integer,
	`preparedness_score` real,
	`embedding` F32_BLOB(768),
	`embedding_model` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`reposted_from_job_id`) REFERENCES `job_postings`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "job_postings_no_self_repost" CHECK("job_postings"."reposted_from_job_id" <> "job_postings"."id")
);
--> statement-breakpoint
CREATE INDEX `job_postings_deadline_on_idx` ON `job_postings` (`deadline_on`);--> statement-breakpoint
CREATE UNIQUE INDEX `job_postings_reposted_from_uq` ON `job_postings` (`reposted_from_job_id`);--> statement-breakpoint
CREATE TABLE `stage_history` (
	`id` text PRIMARY KEY NOT NULL,
	`application_id` text NOT NULL,
	`from_stage` text,
	`to_stage` text NOT NULL,
	`rejection_reason` text,
	`note` text,
	`changed_at` integer NOT NULL,
	FOREIGN KEY (`application_id`) REFERENCES `applications`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `stage_history_application_changed_idx` ON `stage_history` (`application_id`,`changed_at`);--> statement-breakpoint
CREATE TABLE `files` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`sha256` text NOT NULL,
	`content` blob NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `profile` (
	`id` integer PRIMARY KEY NOT NULL,
	`manual_demographics` text,
	`manual_professional_data` text,
	`resume_file_id` text,
	`resume_corpus_text` text,
	`embedding` F32_BLOB(768),
	`embedding_model` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`resume_file_id`) REFERENCES `files`(`id`) ON UPDATE no action ON DELETE set null,
	CONSTRAINT "profile_single_row" CHECK("profile"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE `reminder_dismissals` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`subject` text NOT NULL,
	`trigger_key` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `reminder_dismissals_uq` ON `reminder_dismissals` (`type`,`subject`,`trigger_key`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`type` text NOT NULL,
	`payload` text NOT NULL,
	`status` text NOT NULL,
	`attempts` integer DEFAULT 0 NOT NULL,
	`last_error` text,
	`run_after` integer NOT NULL,
	`dedupe_key` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsec') * 1000 as integer)) NOT NULL
);
--> statement-breakpoint
CREATE INDEX `tasks_status_run_after_idx` ON `tasks` (`status`,`run_after`);--> statement-breakpoint
CREATE UNIQUE INDEX `tasks_dedupe_queued_uq` ON `tasks` (`dedupe_key`) WHERE "tasks"."status" = 'queued';