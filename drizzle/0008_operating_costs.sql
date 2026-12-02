CREATE TABLE `business_expenses` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`locationId` int NOT NULL,
	`expenseDate` date NOT NULL,
	`category` enum('folha','aluguel','energia','agua','manutencao','impostos','sistemas','outros') NOT NULL,
	`description` varchar(200) NOT NULL,
	`amountCents` bigint NOT NULL,
	`createdBy` int NOT NULL,
	`createdAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`canceledAt` timestamp(3),
	`canceledBy` int,
	`cancelReason` varchar(200),
	CONSTRAINT `business_expenses_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `business_fixed_costs` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`locationId` int NOT NULL,
	`category` enum('folha','aluguel','energia','agua','manutencao','impostos','sistemas','outros') NOT NULL,
	`description` varchar(200) NOT NULL,
	`monthlyAmountCents` bigint NOT NULL,
	`startMonth` varchar(7) NOT NULL,
	`endMonth` varchar(7),
	`createdBy` int NOT NULL,
	`createdAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`endedBy` int,
	CONSTRAINT `business_fixed_costs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `business_payment_fee_rates` (
	`id` int AUTO_INCREMENT NOT NULL,
	`organizationId` int NOT NULL,
	`locationId` int NOT NULL,
	`paymentMethod` enum('pix','debito','credito') NOT NULL,
	`basisPoints` int NOT NULL,
	`effectiveFrom` date NOT NULL,
	`createdBy` int NOT NULL,
	`createdAt` timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `business_payment_fee_rates_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `business_expenses` ADD CONSTRAINT `expense_location_fk` FOREIGN KEY (`organizationId`,`locationId`) REFERENCES `business_locations`(`organizationId`,`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_expenses` ADD CONSTRAINT `expense_author_fk` FOREIGN KEY (`createdBy`) REFERENCES `business_users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_expenses` ADD CONSTRAINT `expense_canceler_fk` FOREIGN KEY (`canceledBy`) REFERENCES `business_users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_fixed_costs` ADD CONSTRAINT `fixed_cost_location_fk` FOREIGN KEY (`organizationId`,`locationId`) REFERENCES `business_locations`(`organizationId`,`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_fixed_costs` ADD CONSTRAINT `fixed_cost_author_fk` FOREIGN KEY (`createdBy`) REFERENCES `business_users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_fixed_costs` ADD CONSTRAINT `fixed_cost_ender_fk` FOREIGN KEY (`endedBy`) REFERENCES `business_users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_payment_fee_rates` ADD CONSTRAINT `fee_rate_location_fk` FOREIGN KEY (`organizationId`,`locationId`) REFERENCES `business_locations`(`organizationId`,`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `business_payment_fee_rates` ADD CONSTRAINT `fee_rate_author_fk` FOREIGN KEY (`createdBy`) REFERENCES `business_users`(`id`) ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `expense_scope_date_idx` ON `business_expenses` (`organizationId`,`locationId`,`expenseDate`);--> statement-breakpoint
CREATE INDEX `fixed_cost_scope_idx` ON `business_fixed_costs` (`organizationId`,`locationId`,`startMonth`);--> statement-breakpoint
CREATE INDEX `fee_rate_scope_idx` ON `business_payment_fee_rates` (`organizationId`,`locationId`,`paymentMethod`,`effectiveFrom`);