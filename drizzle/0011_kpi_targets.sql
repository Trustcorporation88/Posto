CREATE TABLE `business_kpi_targets` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`locationId` int NOT NULL,
	`kpi` varchar(32) NOT NULL,
	`value` bigint NOT NULL,
	`effectiveMonth` varchar(7) NOT NULL,
	`createdBy` int NOT NULL,
	`createdAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `business_kpi_targets_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `business_kpi_targets` ADD CONSTRAINT `kpi_target_location_fk` FOREIGN KEY (`organizationId`,`locationId`) REFERENCES `business_locations`(`organizationId`,`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_kpi_targets` ADD CONSTRAINT `kpi_target_author_fk` FOREIGN KEY (`createdBy`) REFERENCES `business_users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `kpi_target_scope_idx` ON `business_kpi_targets` (`organizationId`,`locationId`,`kpi`,`effectiveMonth`);