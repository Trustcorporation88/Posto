CREATE TABLE `business_account_months` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`locationId` int NOT NULL,
	`account` varchar(32) NOT NULL,
	`month` varchar(7) NOT NULL,
	`salesCents` bigint NOT NULL,
	`costCents` bigint NOT NULL,
	`note` varchar(200),
	`createdBy` int NOT NULL,
	`createdAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `business_account_months_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `business_account_months` ADD CONSTRAINT `account_month_location_fk` FOREIGN KEY (`organizationId`,`locationId`) REFERENCES `business_locations`(`organizationId`,`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_account_months` ADD CONSTRAINT `account_month_author_fk` FOREIGN KEY (`createdBy`) REFERENCES `business_users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `account_month_scope_idx` ON `business_account_months` (`organizationId`,`locationId`,`month`,`account`);