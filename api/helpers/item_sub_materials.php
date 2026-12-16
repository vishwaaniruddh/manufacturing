<?php
// api/helpers/item_sub_materials.php

class ItemSubMaterialsHelper {
    private static $schemaChecked = false;

    /**
     * Ensure per-line-item sub-material override tables exist.
     * Must never execute DDL inside an active transaction (MySQL DDL implicitly commits).
     */
    public static function ensureSchema($db) {
        if (self::$schemaChecked) return;
        if ($db instanceof PDO && $db->inTransaction()) return;
        self::$schemaChecked = true;
        try {
            $existing = $db->query("SHOW TABLES LIKE '%_item_sub_materials'")->fetchAll(PDO::FETCH_COLUMN);
            if (!in_array('quotation_item_sub_materials', $existing, true)) {
                $db->exec("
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
                    ) ENGINE=InnoDB
                ");
            }
            if (!in_array('purchase_order_item_sub_materials', $existing, true)) {
                $db->exec("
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
                    ) ENGINE=InnoDB
                ");
            }
        } catch (Exception $e) {
            // Non-fatal if DB user lacks DDL privilege
        }
    }

    /**
     * Normalize incoming sub_materials array for a single line item.
     */
    public static function normalizeSubMaterials($rawSubs, $orderQty) {
        if (!is_array($rawSubs)) return [];
        $orderQty = max(0.0, floatval($orderQty));
        $normalized = [];

        foreach ($rawSubs as $sub) {
            $subId = intval($sub['sub_product_id'] ?? 0);
            if ($subId <= 0) continue;

            $hasTotal = array_key_exists('total_required', $sub) && $sub['total_required'] !== '' && $sub['total_required'] !== null;
            $hasPerUnit = array_key_exists('quantity_per_unit', $sub) || array_key_exists('quantity_required', $sub);
            $rawPerUnit = floatval($sub['quantity_per_unit'] ?? $sub['quantity_required'] ?? 0);
            $rawTotal = $hasTotal ? floatval($sub['total_required']) : ($rawPerUnit * $orderQty);

            if ($rawTotal < 0 || $rawPerUnit < 0) {
                throw new InvalidArgumentException("Sub-material required quantity cannot be negative.");
            }

            if ($hasTotal && $orderQty > 0) {
                $qtyPerUnit = round($rawTotal / $orderQty, 4);
                $totalReq = round($rawTotal, 4);
            } elseif ($hasPerUnit) {
                $qtyPerUnit = round($rawPerUnit, 4);
                $totalReq = round($qtyPerUnit * $orderQty, 4);
            } else {
                $qtyPerUnit = 0.0;
                $totalReq = 0.0;
            }

            $unitPrice = floatval($sub['unit_price'] ?? $sub['unit_cost'] ?? 0);
            if ($unitPrice < 0) {
                throw new InvalidArgumentException("Sub-material unit price cannot be negative.");
            }

            $normalized[$subId] = [
                'sub_product_id' => $subId,
                'quantity_per_unit' => $qtyPerUnit,
                'total_required' => $totalReq,
                'unit_price' => round($unitPrice, 2),
                'notes' => isset($sub['notes']) && trim((string)$sub['notes']) !== '' ? trim((string)$sub['notes']) : null
            ];
        }

        return array_values($normalized);
    }

    /**
     * Replace saved sub-materials for a quotation_item or purchase_order_item.
     */
    public static function saveForItem($db, $table, $fkCol, $itemId, array $normalizedSubs) {
        self::ensureSchema($db);
        $del = $db->prepare("DELETE FROM `{$table}` WHERE `{$fkCol}` = ?");
        $del->execute([$itemId]);

        if (empty($normalizedSubs)) return;

        $ins = $db->prepare("
            INSERT INTO `{$table}` (`{$fkCol}`, sub_product_id, quantity_per_unit, total_required, unit_price, notes)
            VALUES (?, ?, ?, ?, ?, ?)
        ");
        foreach ($normalizedSubs as $sub) {
            $ins->execute([
                $itemId,
                $sub['sub_product_id'],
                $sub['quantity_per_unit'],
                $sub['total_required'],
                $sub['unit_price'],
                $sub['notes']
            ]);
        }
    }

    /**
     * Fetch effective sub-materials for a list of quotation/PO items (custom rows if saved, else product BOM defaults).
     */
    public static function attachToItems($db, $table, $fkCol, array &$items) {
        self::ensureSchema($db);
        if (empty($items)) return;

        $customStmt = $db->prepare("
            SELECT ism.sub_product_id, ism.quantity_per_unit, ism.total_required, ism.unit_price, ism.notes,
                   sp.name AS sub_product_name, sp.sku AS sub_product_sku, sp.uom, sp.current_stock,
                   sp.unit_price AS master_unit_price, sp.category
            FROM `{$table}` ism
            JOIN products sp ON ism.sub_product_id = sp.id
            WHERE ism.`{$fkCol}` = ?
            ORDER BY ism.id ASC
        ");

        $defaultStmt = $db->prepare("
            SELECT psa.sub_product_id, psa.quantity_required AS quantity_per_unit, psa.notes,
                   sp.name AS sub_product_name, sp.sku AS sub_product_sku, sp.uom, sp.current_stock,
                   sp.unit_price, sp.unit_price AS master_unit_price, sp.category
            FROM product_sub_assemblies psa
            JOIN products sp ON psa.sub_product_id = sp.id
            WHERE psa.parent_product_id = ?
            ORDER BY psa.id ASC
        ");

        foreach ($items as &$it) {
            $itemId = intval($it['id'] ?? 0);
            $prodId = intval($it['product_id'] ?? 0);
            $orderQty = floatval($it['quantity'] ?? $it['ordered_qty'] ?? 0);

            $rows = [];
            $isCustom = false;
            if ($itemId > 0) {
                $customStmt->execute([$itemId]);
                $rows = $customStmt->fetchAll();
                if (!empty($rows)) {
                    $isCustom = true;
                }
            }

            if (!$isCustom && $prodId > 0) {
                $defaultStmt->execute([$prodId]);
                $rows = $defaultStmt->fetchAll();
            }

            $formatted = [];
            foreach ($rows as $r) {
                $perUnit = floatval($r['quantity_per_unit']);
                $totalReq = $isCustom ? floatval($r['total_required']) : round($perUnit * $orderQty, 4);
                $unitPrice = floatval($r['unit_price']);
                $formatted[] = [
                    'sub_product_id' => intval($r['sub_product_id']),
                    'sub_product_sku' => $r['sub_product_sku'],
                    'sub_product_name' => $r['sub_product_name'],
                    'uom' => $r['uom'] ?: 'Units',
                    'category' => $r['category'] ?? null,
                    'quantity_required' => $perUnit,
                    'quantity_per_unit' => $perUnit,
                    'total_required' => $totalReq,
                    'unit_cost' => $unitPrice,
                    'unit_price' => $unitPrice,
                    'master_unit_price' => floatval($r['master_unit_price'] ?? $unitPrice),
                    'current_stock' => floatval($r['current_stock']),
                    'notes' => $r['notes'] ?? null,
                    'is_custom' => $isCustom
                ];
            }
            $it['sub_materials'] = $formatted;
        }
        unset($it);
    }

    /**
     * Copy saved custom sub-materials from quotation_items to newly inserted purchase_order_items when PO is created from a quote without explicit items payload.
     */
    public static function copyQuoteItemSubs($db, $quotationItemId, $poItemId) {
        self::ensureSchema($db);
        $stmt = $db->prepare("
            SELECT sub_product_id, quantity_per_unit, total_required, unit_price, notes
            FROM quotation_item_sub_materials
            WHERE quotation_item_id = ?
            ORDER BY id ASC
        ");
        $stmt->execute([$quotationItemId]);
        $rows = $stmt->fetchAll();
        if (empty($rows)) return;

        $ins = $db->prepare("
            INSERT INTO purchase_order_item_sub_materials (po_item_id, sub_product_id, quantity_per_unit, total_required, unit_price, notes)
            VALUES (?, ?, ?, ?, ?, ?)
        ");
        foreach ($rows as $r) {
            $ins->execute([
                $poItemId,
                intval($r['sub_product_id']),
                floatval($r['quantity_per_unit']),
                floatval($r['total_required']),
                floatval($r['unit_price']),
                $r['notes']
            ]);
        }
    }

    /**
     * Persist inline Inventory stock adjustments for sub-materials inside products table.
     */
    public static function applyStockUpdates($db, $stockUpdates, $auditModule = 'inventory', $refCode = '') {
        if (!is_array($stockUpdates) || empty($stockUpdates)) return [];

        $selStmt = $db->prepare("SELECT id, sku, name, current_stock FROM products WHERE id = ?");
        $updStmt = $db->prepare("UPDATE products SET current_stock = ? WHERE id = ?");
        $changes = [];

        foreach ($stockUpdates as $entry) {
            $subId = intval($entry['sub_product_id'] ?? $entry['id'] ?? 0);
            if ($subId <= 0 || !array_key_exists('current_stock', $entry)) continue;
            $newStock = round(floatval($entry['current_stock']), 2);
            if ($newStock < 0) {
                throw new InvalidArgumentException("Stock cannot be negative.");
            }

            $selStmt->execute([$subId]);
            $prod = $selStmt->fetch();
            if (!$prod) continue;

            $oldStock = round(floatval($prod['current_stock']), 2);
            if (abs($oldStock - $newStock) >= 0.005) {
                $updStmt->execute([$newStock, $subId]);
                $changes[] = "{$prod['sku']} ({$oldStock} -> {$newStock})";
            }
        }

        if (!empty($changes)) {
            Audit::log(
                $db,
                $auditModule,
                'update_stock',
                'Inventory',
                $refCode ?: 'SUB-STOCK',
                "Updated sub-material inventory stock" . ($refCode ? " from {$refCode}" : '') . ": " . implode(', ', $changes)
            );
        }

        return $changes;
    }
}
