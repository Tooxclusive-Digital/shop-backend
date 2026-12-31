CREATE TABLE "health_check_results" (
	"check_key" varchar(64) PRIMARY KEY NOT NULL,
	"status" varchar(16) NOT NULL,
	"found_count" integer DEFAULT 0 NOT NULL,
	"items" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"emailed_refs" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"found_since" timestamp with time zone,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "scheduled_job_runs" (
	"job" varchar(64) PRIMARY KEY NOT NULL,
	"first_run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_run_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_duration_ms" integer NOT NULL,
	"last_status" varchar(16) NOT NULL,
	"last_ok_at" timestamp with time zone,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"errors_in_a_row" integer DEFAULT 0 NOT NULL
);
