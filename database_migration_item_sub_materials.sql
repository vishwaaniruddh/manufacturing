-- database_migration_item_sub_materials.sql
-- Stores per-line-item editable Required Sub-Materials (Qty & Unit Price) for Quotations and Purchase Orders.

CREATE TABLE IF NOT EXISTS `quotation_item_sub_materials` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `quotation_item_id` INT NOT NULL,
    `sub_product_id` INT NOT NULL,
    `quantity_per_unit` DECIMAL(12,4) NOT NULL DEFAULT 1.0000,
    `total_required` DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
    `unit_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    `notes` VARCHAR(255) NULL,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY `uq_qi_sub` (`quotation_item_id`, `sub_product_id`),
    FOREIGN KEY (`quotation_item_id`) REFERENCES `quotation_items`(`id`) ON DELETE CASCADE,
    FOREIGN KEY (`sub_product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS `purchase_order_item_sub_materials` (
    `id` INT AUTO_INCREMENT PRIMARY KEY,
    `po_item_id` INT NOT NULL,
    `sub_product_id` INT NOT NULL,
    `quantity_per_unit` DECIMAL(12,4) NOT NULL DEFAULT 1.0000,
    `total_required` DECIMAL(12,4) NOT NULL DEFAULT 0.0000,
    `unit_price` DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    `notes` VARCHAR(255) NULL,
    `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE KEY `uq_poi_sub` (`po_item_id`, `sub_product_id`),
    FOREIGN KEY (`po_item_id`) REFERENCES `purchase_order_items`(`id`) ON DELETE CASCADE,
    FOREIGN KEY (`sub_product_id`) REFERENCES `products`(`id`) ON DELETE CASCADE
) ENGINE=InnoDB;
