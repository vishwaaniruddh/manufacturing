<?php
// api/controllers/ManufacturingController.php
require_once dirname(__DIR__) . '/helpers/wo_stages.php';
require_once dirname(__DIR__) . '/helpers/item_sub_materials.php';

class ManufacturingController {
    private $db;

    public function __construct($pdo) {
        $this->db = $pdo;
        WorkOrderStageTracker::ensureSchema($this->db);
        ItemSubMaterialsHelper::ensureSchema($this->db);
    }

    private function fetchEffectiveSubAssembliesForItem(array $item) {
        ItemSubMaterialsHelper::ensureSchema($this->db);
        $poItemId = intval($item['po_item_id'] ?? 0);
        $productId = intval($item['product_id'] ?? 0);
        $qty = floatval($item['quantity'] ?? 0);
        $orderedQty = isset($item['ordered_qty']) ? floatval($item['ordered_qty']) : $qty;

        if ($poItemId > 0) {
            $customStmt = $this->db->prepare("
                SELECT ism.sub_product_id, ism.quantity_per_unit, ism.total_required, ism.unit_price AS unit_cost, ism.notes,
                       p.name, p.sku, p.uom, p.current_stock, p.category
                FROM purchase_order_item_sub_materials ism
                JOIN products p ON ism.sub_product_id = p.id
                WHERE ism.po_item_id = ?
                ORDER BY ism.id ASC
            ");
            $customStmt->execute([$poItemId]);
            $customRows = $customStmt->fetchAll();
            if (!empty($customRows)) {
                $useExactTotal = ($orderedQty > 0 && abs($qty - $orderedQty) < 0.0001);
                foreach ($customRows as &$cr) {
                    $cr['effective_required'] = $useExactTotal
                        ? floatval($cr['total_required'])
                        : round(floatval($cr['quantity_per_unit']) * $qty, 4);
                }
                unset($cr);
                return $customRows;
            }
        }

        $subStmt = $this->db->prepare("
            SELECT psa.sub_product_id, psa.quantity_required, psa.notes,
                   p.name, p.sku, p.uom, p.current_stock, p.unit_price as unit_cost, p.category
            FROM product_sub_assemblies psa
            JOIN products p ON psa.sub_product_id = p.id
            WHERE psa.parent_product_id = ?
        ");
        $subStmt->execute([$productId]);
        $rows = $subStmt->fetchAll();
        foreach ($rows as &$r) {
            $r['effective_required'] = round(floatval($r['quantity_required']) * $qty, 4);
        }
        unset($r);
        return $rows;
    }

    private function evaluateBomForItems(array $itemsToCheck) {
        $subProductMap = [];
        foreach ($itemsToCheck as $item) {
            foreach ($this->fetchEffectiveSubAssembliesForItem($item) as $sub) {
                $sId = $sub['sub_product_id'];
                $requiredForThis = floatval($sub['effective_required']);

                if (!isset($subProductMap[$sId])) {
                    $subProductMap[$sId] = [
                        'sub_product_id' => $sId,
                        'name' => $sub['name'],
                        'sku' => $sub['sku'],
                        'uom' => $sub['uom'],
                        'category' => $sub['category'],
                        'current_stock' => floatval($sub['current_stock']),
                        'unit_cost' => floatval($sub['unit_cost']),
                        'notes' => $sub['notes'],
                        'total_required' => 0
                    ];
                }
                $subProductMap[$sId]['total_required'] += $requiredForThis;
            }
        }

        $subAssembliesList = [];
        $subAvailableCount = 0;
        $totalSubItems = count($subProductMap);
        $totalSubShortfallCost = 0;

        foreach ($subProductMap as $sub) {
            $stock = $sub['current_stock'];
            $req = $sub['total_required'];
            $shortfall = max(0, $req - $stock);
            $isAvailable = ($stock >= $req);
            if ($isAvailable) {
                $subAvailableCount++;
            }
            $shortfallCost = $shortfall * $sub['unit_cost'];
            $totalSubShortfallCost += $shortfallCost;

            $subAssembliesList[] = [
                'sub_product_id' => $sub['sub_product_id'],
                'name' => $sub['name'],
                'sku' => $sub['sku'],
                'uom' => $sub['uom'],
                'category' => $sub['category'],
                'current_stock' => $stock,
                'total_required' => $req,
                'shortfall' => $shortfall,
                'is_available' => $isAvailable,
                'unit_cost' => $sub['unit_cost'],
                'shortfall_cost' => $shortfallCost,
                'notes' => $sub['notes']
            ];
        }

        $materialMap = [];
        foreach ($itemsToCheck as $item) {
            $bomStmt = $this->db->prepare("
                SELECT pb.raw_material_id, pb.quantity_required, rm.name, rm.sku, rm.uom, rm.current_stock, rm.unit_cost
                FROM product_boms pb
                JOIN raw_materials rm ON pb.raw_material_id = rm.id
                WHERE pb.product_id = ?
            ");
            $bomStmt->execute([$item['product_id']]);
            foreach ($bomStmt->fetchAll() as $bom) {
                $rmId = $bom['raw_material_id'];
                $requiredForThis = $bom['quantity_required'] * $item['quantity'];

                if (!isset($materialMap[$rmId])) {
                    $materialMap[$rmId] = [
                        'raw_material_id' => $rmId,
                        'name' => $bom['name'],
                        'sku' => $bom['sku'],
                        'uom' => $bom['uom'],
                        'current_stock' => floatval($bom['current_stock']),
                        'unit_cost' => floatval($bom['unit_cost']),
                        'total_required' => 0
                    ];
                }
                $materialMap[$rmId]['total_required'] += $requiredForThis;
            }
        }

        $materialsList = [];
        $availableCount = 0;
        $totalItems = count($materialMap);
        $totalShortfallCost = 0;

        foreach ($materialMap as $rm) {
            $stock = $rm['current_stock'];
            $req = $rm['total_required'];
            $shortfall = max(0, $req - $stock);
            $isAvailable = ($stock >= $req);
            if ($isAvailable) {
                $availableCount++;
            }
            $shortfallCost = $shortfall * $rm['unit_cost'];
            $totalShortfallCost += $shortfallCost;

            $materialsList[] = [
                'raw_material_id' => $rm['raw_material_id'],
                'name' => $rm['name'],
                'sku' => $rm['sku'],
                'uom' => $rm['uom'],
                'current_stock' => $stock,
                'total_required' => $req,
                'shortfall' => $shortfall,
                'is_available' => $isAvailable,
                'unit_cost' => $rm['unit_cost'],
                'shortfall_cost' => $shortfallCost
            ];
        }

        $totalRequiredComponents = $totalItems + $totalSubItems;
        $totalAvailableComponents = $availableCount + $subAvailableCount;
        $noBomRequired = ($totalRequiredComponents === 0);

        if ($noBomRequired) {
            $overallStatus = 'full';
        } elseif ($totalAvailableComponents === $totalRequiredComponents) {
            $overallStatus = 'full';
        } elseif ($totalAvailableComponents > 0) {
            $overallStatus = 'partial';
        } else {
            $overallStatus = 'not_found';
        }

        return [
            "material_status" => $overallStatus,
            "overall_status" => $overallStatus,
            "is_eligible_for_manufacturing" => ($overallStatus === 'full'),
            "no_bom_required" => $noBomRequired,
            "shortfall_count" => max(0, $totalRequiredComponents - $totalAvailableComponents),
            "available_materials_count" => $availableCount,
            "total_materials_count" => $totalItems,
            "available_sub_assemblies_count" => $subAvailableCount,
            "total_sub_assemblies_count" => $totalSubItems,
            "total_shortfall_cost" => $totalShortfallCost + $totalSubShortfallCost,
            "sub_assemblies" => $subAssembliesList,
            "materials" => $materialsList
        ];
    }

    /**
     * Check inventory for required products based on BOM explosion
     */
    public function checkMaterials() {
        $b = Response::getBody();
        $poId = !empty($b['po_id']) ? intval($b['po_id']) : null;
        $productId = !empty($b['product_id']) ? intval($b['product_id']) : null;
        $targetQty = floatval($b['target_quantity'] ?? 0);

        if (!$poId && (!$productId || $targetQty <= 0)) {
            Response::error("Either PO ID or Product ID with Target Quantity is required");
        }

        $poItemsAnnotated = [];
        $allItemsLaunched = false;

        if ($poId) {
            $stmt = $this->db->prepare("
                SELECT poi.id, poi.product_id, poi.quantity, p.name, p.sku, p.uom
                FROM purchase_order_items poi
                JOIN products p ON poi.product_id = p.id
                WHERE poi.po_id = ?
                ORDER BY poi.id ASC
            ");
            $stmt->execute([$poId]);
            $poRawItems = $stmt->fetchAll();

            if (empty($poRawItems)) {
                Response::error("No items found in this Purchase Order");
            }

            $woStmt = $this->db->prepare("
                SELECT id, work_order_number, product_id, target_quantity, status
                FROM work_orders
                WHERE po_id = ?
                ORDER BY id ASC
            ");
            $woStmt->execute([$poId]);
            $woByProduct = [];
            foreach ($woStmt->fetchAll() as $woRow) {
                $woByProduct[intval($woRow['product_id'])][] = [
                    'id' => intval($woRow['id']),
                    'work_order_number' => $woRow['work_order_number'],
                    'target_quantity' => intval($woRow['target_quantity']),
                    'status' => $woRow['status']
                ];
            }

            $unlaunchedCheckItems = [];
            $allCheckItems = [];

            foreach ($poRawItems as $item) {
                $pId = intval($item['product_id']);
                $orderedQty = floatval($item['quantity']);
                $launchedList = $woByProduct[$pId] ?? [];
                $launchedQty = array_reduce($launchedList, function ($sum, $w) {
                    return $sum + floatval($w['target_quantity']);
                }, 0.0);
                $remainingQty = max(0.0, $orderedQty - $launchedQty);

                $evalQty = $remainingQty > 0 ? $remainingQty : $orderedQty;
                $poItemId = intval($item['id']);
                $itemEval = $this->evaluateBomForItems([[
                    'po_item_id' => $poItemId,
                    'product_id' => $pId,
                    'quantity' => $evalQty,
                    'ordered_qty' => $orderedQty
                ]]);

                $poItemsAnnotated[] = [
                    'id' => $poItemId,
                    'product_id' => $pId,
                    'sku' => $item['sku'],
                    'name' => $item['name'],
                    'uom' => $item['uom'],
                    'ordered_qty' => $orderedQty,
                    'launched_qty' => $launchedQty,
                    'remaining_qty' => $remainingQty,
                    'is_launched' => ($remainingQty <= 0),
                    'launched_work_orders' => $launchedList,
                    'is_bom_eligible' => $itemEval['is_eligible_for_manufacturing'],
                    'no_bom_required' => $itemEval['no_bom_required'],
                    'shortfall_count' => $itemEval['shortfall_count'],
                    'shortfall_cost' => $itemEval['total_shortfall_cost']
                ];

                $allCheckItems[] = ['po_item_id' => $poItemId, 'product_id' => $pId, 'quantity' => $orderedQty, 'ordered_qty' => $orderedQty];
                if ($remainingQty > 0) {
                    $unlaunchedCheckItems[] = ['po_item_id' => $poItemId, 'product_id' => $pId, 'quantity' => $remainingQty, 'ordered_qty' => $orderedQty];
                }
            }

            ItemSubMaterialsHelper::attachToItems($this->db, 'purchase_order_item_sub_materials', 'po_item_id', $poItemsAnnotated);

            if ($productId) {
                $matched = null;
                foreach ($poItemsAnnotated as $pi) {
                    if ($pi['product_id'] === $productId) {
                        $matched = $pi;
                        break;
                    }
                }
                $qtyUse = $targetQty > 0 ? $targetQty : ($matched ? ($matched['remaining_qty'] > 0 ? $matched['remaining_qty'] : $matched['ordered_qty']) : 1);
                $itemsToCheck = [[
                    'po_item_id' => $matched ? $matched['id'] : 0,
                    'product_id' => $productId,
                    'quantity' => $qtyUse,
                    'ordered_qty' => $matched ? $matched['ordered_qty'] : $qtyUse
                ]];
            } elseif (!empty($unlaunchedCheckItems)) {
                $itemsToCheck = $unlaunchedCheckItems;
            } else {
                $allItemsLaunched = true;
                $itemsToCheck = $allCheckItems;
            }
        } else {
            $itemsToCheck = [['product_id' => $productId, 'quantity' => $targetQty]];
        }

        $result = $this->evaluateBomForItems($itemsToCheck);
        $result['po_items'] = $poItemsAnnotated;
        $result['all_items_launched'] = $allItemsLaunched;
        $result['focused_product_id'] = $productId;

        Response::success("Material inventory check completed", $result);
    }

    /**
     * Create Material Purchase Requisition to Accounts team
     */
    public function createRequisition() {
        $b = Response::getBody();
        if (empty($b['po_id']) || empty($b['items']) || !is_array($b['items'])) {
            Response::error("PO ID and requisition items are required");
        }

        $reqNumber = 'REQ-' . date('Y') . '-' . strtoupper(substr(uniqid(), -5));
        $this->db->beginTransaction();
        try {
            $totalEstCost = 0;
            foreach ($b['items'] as $item) {
                $sf = floatval($item['shortfall'] ?? $item['shortfall_qty'] ?? $item['required_quantity'] ?? $item['quantity'] ?? 0);
                $uc = floatval($item['unit_cost'] ?? 0);
                $totalEstCost += floatval($item['shortfall_cost'] ?? ($sf * $uc));
            }

            $stmt = $this->db->prepare("
                INSERT INTO material_requisitions (requisition_number, po_id, requested_by, status, total_estimated_cost, remarks)
                VALUES (?, ?, ?, 'pending_purchase', ?, ?)
            ");
            $stmt->execute([
                $reqNumber,
                $b['po_id'],
                Response::resolveUserId($this->db, $b['requested_by'] ?? null),
                $totalEstCost,
                $b['remarks'] ?? 'Shortfall materials requested for production fulfillment'
            ]);
            $reqId = $this->db->lastInsertId();

            $itemStmt = $this->db->prepare("
                INSERT INTO material_requisition_items (requisition_id, raw_material_id, item_type, sub_product_id, required_qty, available_qty, shortfall_qty, unit_cost, total_cost, status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
            ");

            foreach ($b['items'] as $item) {
                $shortfall = floatval($item['shortfall'] ?? $item['shortfall_qty'] ?? $item['required_quantity'] ?? $item['quantity'] ?? 0);
                if ($shortfall > 0) {
                    $itemType = $item['item_type'] ?? (!empty($item['sub_product_id']) ? 'sub_product' : 'raw_material');
                    $subId = ($itemType === 'sub_product') ? intval($item['sub_product_id'] ?? $item['product_id'] ?? 0) : null;
                    $rmId = ($itemType === 'raw_material') ? intval($item['raw_material_id'] ?? 0) : null;
                    $unitCost = floatval($item['unit_cost'] ?? 0);
                    $reqQty = floatval($item['total_required'] ?? $item['required_qty'] ?? $item['required_quantity'] ?? $shortfall);
                    $availQty = floatval($item['current_stock'] ?? $item['available_qty'] ?? 0);

                    $itemStmt->execute([
                        $reqId,
                        $rmId,
                        $itemType,
                        $subId,
                        $reqQty,
                        $availQty,
                        $shortfall,
                        $unitCost,
                        $shortfall * $unitCost
                    ]);
                }
            }

            $this->db->commit();
            Audit::log($this->db, 'inventory', 'requisition', 'MaterialRequisition', $reqNumber, "Submitted purchase requisition {$reqNumber} for PO ID {$b['po_id']}. Estimated Shortfall Cost: ₹{$totalEstCost}.");

            Response::success("Material purchase requisition submitted to Accounts successfully", [
                "id" => $reqId,
                "requisition_number" => $reqNumber,
                "total_estimated_cost" => $totalEstCost
            ], 201);
        } catch (Exception $e) {
            $this->db->rollBack();
            Response::error("Failed to create requisition: " . $e->getMessage());
        }
    }

    /**
     * Get all Material Requisitions
     */
    public function getRequisitions() {
        $stmt = $this->db->query("
            SELECT mr.*, po.po_number, po.customer_po_reference, c.company_name as customer_name,
                   u.name as requested_by_name,
                   (SELECT COUNT(*) FROM material_requisition_items mri WHERE mri.requisition_id = mr.id) as item_count
            FROM material_requisitions mr
            JOIN purchase_orders po ON mr.po_id = po.id
            JOIN customers c ON po.customer_id = c.id
            LEFT JOIN users u ON mr.requested_by = u.id
            ORDER BY mr.id DESC
        ");
        $requisitions = $stmt->fetchAll();

        foreach ($requisitions as &$req) {
            $iStmt = $this->db->prepare("
                SELECT mri.*, 
                       COALESCE(rm.name, p.name) as item_name,
                       COALESCE(rm.sku, p.sku) as item_sku,
                       COALESCE(rm.uom, p.uom) as item_uom,
                       COALESCE(rm.current_stock, p.current_stock) as current_stock,
                       rm.name as raw_material_name, rm.sku as raw_material_sku, rm.uom as rm_uom,
                       p.name as sub_product_name, p.sku as sub_product_sku
                FROM material_requisition_items mri
                LEFT JOIN raw_materials rm ON mri.raw_material_id = rm.id
                LEFT JOIN products p ON mri.sub_product_id = p.id
                WHERE mri.requisition_id = ?
            ");
            $iStmt->execute([$req['id']]);
            $req['items'] = $iStmt->fetchAll();
        }

        Response::success("Material requisitions fetched", $requisitions);
    }

    /**
     * Inventory / Accounts fulfills the purchase requisition: updates raw_materials and sub_products inventory
     */
    public function fulfillRequisition($id) {
        $b = Response::getBody();
        $itemQuantities = is_array($b['item_quantities'] ?? null) ? $b['item_quantities'] : [];

        $reqStmt = $this->db->prepare("SELECT * FROM material_requisitions WHERE id = ?");
        $reqStmt->execute([$id]);
        $reqRow = $reqStmt->fetch();
        if (!$reqRow) {
            Response::error("Material request not found", 404);
        }
        if ($reqRow['status'] === 'fulfilled') {
            Response::error("This material request has already been fulfilled and added to stock.");
        }

        $this->db->beginTransaction();
        try {
            $stmt = $this->db->prepare("SELECT * FROM material_requisition_items WHERE requisition_id = ?");
            $stmt->execute([$id]);
            $items = $stmt->fetchAll();

            $updateRawStock = $this->db->prepare("UPDATE raw_materials SET current_stock = current_stock + ? WHERE id = ?");
            $updateSubStock = $this->db->prepare("UPDATE products SET current_stock = current_stock + ? WHERE id = ?");
            $updateItem = $this->db->prepare("UPDATE material_requisition_items SET status = 'received' WHERE id = ?");

            foreach ($items as $item) {
                $itemIdKey = (string)$item['id'];
                $addQty = array_key_exists($itemIdKey, $itemQuantities)
                    ? max(0.0, floatval($itemQuantities[$itemIdKey]))
                    : floatval($item['shortfall_qty']);

                if ($addQty > 0) {
                    if (($item['item_type'] ?? 'raw_material') === 'sub_product' && !empty($item['sub_product_id'])) {
                        $updateSubStock->execute([$addQty, $item['sub_product_id']]);
                    } elseif (!empty($item['raw_material_id'])) {
                        $updateRawStock->execute([$addQty, $item['raw_material_id']]);
                    }
                }
                $updateItem->execute([$item['id']]);
            }

            $uStmt = $this->db->prepare("UPDATE material_requisitions SET status = 'fulfilled' WHERE id = ?");
            $uStmt->execute([$id]);

            $this->db->commit();
            Audit::log($this->db, 'inventory', 'fulfill', 'MaterialRequisition', $reqRow['requisition_number'] ?? (string)$id, "Inventory fulfilled material request {$reqRow['requisition_number']}. Added requested materials/sub-products into warehouse stock.");

            Response::success("Material request fulfilled! Requested stock has been added to inventory. Manufacturing is now unlocked.");
        } catch (Exception $e) {
            if ($this->db->inTransaction()) {
                $this->db->rollBack();
            }
            Response::error("Failed to fulfill requisition: " . $e->getMessage());
        }
    }

    /**
     * Work Orders: List all work orders
     */
    public function getWorkOrders() {
        $sql = "
            SELECT wo.*, po.po_number, po.customer_po_reference, c.company_name as customer_name,
                   p.name as product_name, p.sku as product_sku, p.uom,
                   (SELECT COUNT(*) FROM manufacturing_stages ms WHERE ms.work_order_id = wo.id) as total_stages,
                   (SELECT COUNT(*) FROM quality_inspections qi WHERE qi.work_order_id = wo.id) as inspection_count,
                   (SELECT COUNT(*) FROM dispatches d WHERE d.work_order_id = wo.id) as dispatch_count,
                   (SELECT COUNT(*) FROM work_order_components woc WHERE woc.work_order_id = wo.id AND woc.item_type = 'finished_good' AND woc.status = 'rework') as rework_components_count,
                   (SELECT COUNT(DISTINCT wocs.level_number) FROM work_order_component_stages wocs JOIN work_order_components woc2 ON wocs.component_id = woc2.id WHERE wocs.work_order_id = wo.id AND woc2.item_type = 'finished_good' AND (wocs.pending_qty + wocs.rework_qty) > 0) as active_levels_count
            FROM work_orders wo
            JOIN purchase_orders po ON wo.po_id = po.id
            JOIN customers c ON po.customer_id = c.id
            JOIN products p ON wo.product_id = p.id
            ORDER BY wo.id DESC
        ";
        $stmt = $this->db->query($sql);
        Response::success("Work orders fetched", $stmt->fetchAll());
    }

    /**
     * Work Order Details with Independent Per-Component & Per-Unit 5-Level QC Progression
     */
    public function getWorkOrder($id) {
        $stmt = $this->db->prepare("
            SELECT wo.*, po.po_number, po.customer_po_reference, po.total_amount, po.po_date, po.delivery_deadline,
                   c.company_name as customer_name, c.contact_person, c.email as customer_email,
                   p.name as product_name, p.sku as product_sku, p.uom, p.unit_price
            FROM work_orders wo
            JOIN purchase_orders po ON wo.po_id = po.id
            JOIN customers c ON po.customer_id = c.id
            JOIN products p ON wo.product_id = p.id
            WHERE wo.id = ?
        ");
        $stmt->execute([$id]);
        $wo = $stmt->fetch();

        if (!$wo) {
            Response::error("Work order not found", 404);
        }

        // Guarantee per-component & per-unit stage tracker rows exist (and backfill historical runs if needed)
        WorkOrderStageTracker::ensureSeeded($this->db, $id, $wo);

        // Refresh WO header after potential backfill/reconciliation
        $stmt->execute([$id]);
        $wo = $stmt->fetch();

        // Fetch authoritative End Product tracking row (5-level check tracks End Product)
        $compStmt = $this->db->prepare("
            SELECT woc.id as component_id, woc.work_order_id, woc.product_id, woc.item_type,
                   woc.role_notes, woc.target_quantity, woc.passed_quantity, woc.rejected_quantity,
                   woc.current_level, woc.status as component_status,
                   woc.last_defect_reason, woc.last_remarks, woc.updated_at,
                   p.name as product_name, p.sku as product_sku, p.uom
            FROM work_order_components woc
            JOIN products p ON woc.product_id = p.id
            WHERE woc.work_order_id = ? AND woc.item_type = 'finished_good'
            ORDER BY woc.id ASC
        ");
        $compStmt->execute([$id]);
        $components = $compStmt->fetchAll();

        // Attach read-only list of sub-materials allocated/consumed to manufacture this End Product
        $poiMatchStmt = $this->db->prepare("SELECT id, quantity FROM purchase_order_items WHERE po_id = ? AND product_id = ? ORDER BY id ASC LIMIT 1");
        $poiMatchStmt->execute([intval($wo['po_id']), intval($wo['product_id'])]);
        $poiMatch = $poiMatchStmt->fetch();

        $woTargetQty = floatval($wo['target_quantity'] ?? 0);
        $effectiveSubs = $this->fetchEffectiveSubAssembliesForItem([
            'po_item_id' => $poiMatch ? intval($poiMatch['id']) : 0,
            'product_id' => intval($wo['product_id']),
            'quantity' => $woTargetQty,
            'ordered_qty' => $poiMatch ? floatval($poiMatch['quantity']) : $woTargetQty
        ]);

        $consumedSubs = [];
        foreach ($effectiveSubs as $subRow) {
            $perUnit = floatval($subRow['quantity_per_unit'] ?? $subRow['quantity_required'] ?? 0);
            $totalNeeded = floatval($subRow['effective_required']);
            $unitPrice = floatval($subRow['unit_cost']);
            $consumedSubs[] = [
                'sub_product_id' => intval($subRow['sub_product_id']),
                'sku' => $subRow['sku'],
                'name' => $subRow['name'],
                'uom' => $subRow['uom'],
                'notes' => $subRow['notes'],
                'quantity_per_unit' => $perUnit,
                'total_consumed_qty' => $totalNeeded,
                'unit_price' => $unitPrice,
                'total_cost' => round($totalNeeded * $unitPrice, 2)
            ];
        }
        $wo['consumed_sub_materials'] = $consumedSubs;

        // Fetch authoritative per-component, per-level unit distribution
        $wocsStmt = $this->db->prepare("
            SELECT * FROM work_order_component_stages
            WHERE work_order_id = ?
            ORDER BY component_id ASC, level_number ASC
        ");
        $wocsStmt->execute([$id]);
        $wocsByCompLvl = [];
        foreach ($wocsStmt->fetchAll() as $sr) {
            $wocsByCompLvl[intval($sr['component_id'])][intval($sr['level_number'])] = $sr;
        }

        foreach ($components as &$cRef) {
            $cid = intval($cRef['component_id']);
            $dist = [];
            for ($l = 1; $l <= 5; $l++) {
                $sr = $wocsByCompLvl[$cid][$l] ?? null;
                $dist[$l] = [
                    'pending_qty' => $sr ? intval($sr['pending_qty']) : 0,
                    'rework_qty' => $sr ? intval($sr['rework_qty']) : 0,
                    'passed_qty' => $sr ? intval($sr['passed_qty']) : 0
                ];
            }
            $cRef['stage_distribution'] = $dist;
        }
        unset($cRef);
        $wo['product_components'] = $components;

        // Fetch the 5 sequential stages (without duplicating rows when multiple inspections occurred)
        $sStmt = $this->db->prepare("
            SELECT ms.*
            FROM manufacturing_stages ms
            WHERE ms.work_order_id = ?
            ORDER BY ms.level_number ASC
        ");
        $sStmt->execute([$id]);
        $stages = $sStmt->fetchAll();

        $latestInspStmt = $this->db->prepare("
            SELECT id, inspector_name, passed_qty, rejected_qty, qc_status, remarks, defect_reason, inspection_date
            FROM quality_inspections
            WHERE stage_id = ?
            ORDER BY id DESC
        ");

        $stageItemHistStmt = $this->db->prepare("
            SELECT qii.*, qi.inspector_name, qi.inspection_date
            FROM quality_inspection_items qii
            JOIN quality_inspections qi ON qii.inspection_id = qi.id
            WHERE qi.stage_id = ?
            ORDER BY qi.id DESC, qii.id DESC
        ");

        foreach ($stages as &$st) {
            $lvl = intval($st['level_number']);

            $latestInspStmt->execute([$st['id']]);
            $inspRuns = $latestInspStmt->fetchAll();
            $latestInsp = $inspRuns[0] ?? null;

            $st['inspection_runs'] = count($inspRuns);
            $st['inspection_id'] = $latestInsp['id'] ?? null;
            $st['inspector_name'] = $latestInsp['inspector_name'] ?? null;
            $st['passed_qty'] = $latestInsp['passed_qty'] ?? null;
            $st['rejected_qty'] = $latestInsp['rejected_qty'] ?? 0;
            $st['qc_status'] = $latestInsp['qc_status'] ?? null;
            $st['qc_remarks'] = $latestInsp['remarks'] ?? null;
            $st['defect_reason'] = $latestInsp['defect_reason'] ?? null;
            $st['inspection_date'] = $latestInsp['inspection_date'] ?? null;

            // Latest QC row per product/type at this specific stage
            $stageItemHistStmt->execute([$st['id']]);
            $latestItemByKey = [];
            foreach ($stageItemHistStmt->fetchAll() as $histRow) {
                $k = intval($histRow['product_id']) . ':' . ($histRow['item_type'] ?? 'finished_good');
                if (!isset($latestItemByKey[$k])) {
                    $latestItemByKey[$k] = $histRow;
                }
            }

            $stageItems = [];
            $readyCount = 0;
            $reworkCount = 0;
            $clearedCount = 0;
            $heldBelowCount = 0;
            $readyUnits = 0;
            $pendingUnits = 0;
            $reworkUnits = 0;
            $passedUnits = 0;
            $waitingUpstreamUnits = 0;

            foreach ($components as $comp) {
                $cid = intval($comp['component_id']);
                $totalTarget = intval($comp['target_quantity']);
                $sr = $wocsByCompLvl[$cid][$lvl] ?? [
                    'pending_qty' => 0,
                    'rework_qty' => 0,
                    'passed_qty' => 0,
                    'rejected_qty' => 0,
                    'defect_reason' => null,
                    'remarks' => null,
                    'inspector_name' => null
                ];
                $k = intval($comp['product_id']) . ':' . $comp['item_type'];
                $hist = $latestItemByKey[$k] ?? null;

                $pend = intval($sr['pending_qty']);
                $rew = intval($sr['rework_qty']);
                $pas = intval($sr['passed_qty']);
                $inspectableQty = $pend + $rew;

                $upstreamPool = 0;
                $firstActiveUpstreamLvl = null;
                for ($uLvl = 1; $uLvl < $lvl; $uLvl++) {
                    $usr = $wocsByCompLvl[$cid][$uLvl] ?? ['pending_qty' => 0, 'rework_qty' => 0];
                    $uPool = intval($usr['pending_qty']) + intval($usr['rework_qty']);
                    if ($uPool > 0) {
                        $upstreamPool += $uPool;
                        if ($firstActiveUpstreamLvl === null) {
                            $firstActiveUpstreamLvl = $uLvl;
                        }
                    }
                }

                if ($inspectableQty === 0 && $pas >= $totalTarget) {
                    $clearedCount++;
                    $compStageState = 'passed_next';
                } elseif ($rew > 0) {
                    $readyCount++;
                    $reworkCount++;
                    $compStageState = 'stuck_rework';
                } elseif ($pend > 0) {
                    $readyCount++;
                    $compStageState = 'ready_for_qc';
                } elseif ($pas > 0) {
                    $compStageState = 'partial_passed_waiting';
                } else {
                    $compStageState = 'waiting_previous';
                }

                if ($upstreamPool > 0) {
                    $heldBelowCount++;
                    $waitingUpstreamUnits += $upstreamPool;
                }

                $readyUnits += $inspectableQty;
                $pendingUnits += $pend;
                $reworkUnits += $rew;
                $passedUnits += $pas;

                $defaultRemark = $clearedCount > 0 && $compStageState === 'passed_next'
                    ? 'Cleared stage specifications'
                    : ($compStageState === 'stuck_rework'
                        ? ($sr['defect_reason'] ?: ($hist['defect_reason'] ?? 'Held for rework at Level ' . $lvl))
                        : ($compStageState === 'ready_for_qc'
                            ? "{$inspectableQty} unit(s) queued for Level {$lvl} QC"
                            : ($compStageState === 'partial_passed_waiting'
                                ? "{$pas} unit(s) advanced; awaiting {$upstreamPool} unit(s) from Level {$firstActiveUpstreamLvl}"
                                : ($firstActiveUpstreamLvl ? "Waiting — {$upstreamPool} unit(s) at Level {$firstActiveUpstreamLvl}" : 'Awaiting prior level'))));

                $stageItems[] = [
                    'component_id' => $cid,
                    'product_id' => intval($comp['product_id']),
                    'product_name' => $comp['product_name'],
                    'product_sku' => $comp['product_sku'],
                    'uom' => $comp['uom'],
                    'item_type' => $comp['item_type'],
                    'role_notes' => $comp['role_notes'],
                    'target_quantity' => $totalTarget,
                    'inspectable_qty' => $inspectableQty,
                    'pending_qty' => $pend,
                    'rework_qty' => $rew,
                    'passed_qty' => $pas,
                    'rejected_qty' => $rew > 0 ? $rew : 0,
                    'upstream_waiting_qty' => $upstreamPool,
                    'upstream_level' => $firstActiveUpstreamLvl,
                    'current_component_level' => intval($comp['current_level']),
                    'component_status' => $comp['component_status'],
                    'component_stage_state' => $compStageState,
                    'qc_status' => ($compStageState === 'passed_next')
                        ? 'passed'
                        : (($compStageState === 'stuck_rework')
                            ? 'rework'
                            : (($compStageState === 'ready_for_qc') ? 'in_progress' : 'queued')),
                    'defect_reason' => ($rew > 0) ? ($sr['defect_reason'] ?: ($hist['defect_reason'] ?? null)) : ($sr['defect_reason'] ?? null),
                    'remarks' => ($rew > 0 && !empty($sr['defect_reason'])) ? $sr['defect_reason'] : ($sr['remarks'] ?: $defaultRemark),
                    'inspector_name' => $sr['inspector_name'] ?: ($hist['inspector_name'] ?? null)
                ];
            }

            $st['ready_count'] = $readyCount;
            $st['rework_count'] = $reworkCount;
            $st['cleared_count'] = $clearedCount;
            $st['held_below_count'] = $heldBelowCount;
            $st['ready_units'] = $readyUnits;
            $st['pending_units'] = $pendingUnits;
            $st['rework_units'] = $reworkUnits;
            $st['passed_units'] = $passedUnits;
            $st['waiting_upstream_units'] = $waitingUpstreamUnits;
            $st['total_components'] = count($components);
            $st['can_inspect'] = ($readyCount > 0 && $readyUnits > 0);
            $st['inspected_items'] = $stageItems;
        }
        unset($st);
        $wo['stages'] = $stages;

        // Dispatches
        $dStmt = $this->db->prepare("
            SELECT d.*, cr.name as courier_name, cr.tracking_url_template
            FROM dispatches d
            LEFT JOIN couriers cr ON d.courier_id = cr.id
            WHERE d.work_order_id = ?
        ");
        $dStmt->execute([$id]);
        $wo['dispatches'] = $dStmt->fetchAll();

        Response::success("Work order details", $wo);
    }

    /**
     * Start Manufacturing Work Order: initializes 5 sequential stages
     */
    public function startWorkOrder() {
        $b = Response::getBody();
        if (empty($b['po_id']) || empty($b['product_id']) || empty($b['target_quantity'])) {
            Response::error("PO ID, Product ID, and Target Quantity are required");
        }

        $woNumber = 'WO-' . date('Y') . '-' . strtoupper(substr(uniqid(), -5));
        $targetQty = intval($b['target_quantity']);
        $productId = intval($b['product_id']);
        $poId = intval($b['po_id']);

        $this->db->beginTransaction();
        try {
            // 1. Deduct sub-assemblies/sub-products (using PO item overrides if present, else product BOM)
            $poiMatchStmt = $this->db->prepare("SELECT id, quantity FROM purchase_order_items WHERE po_id = ? AND product_id = ? ORDER BY id ASC LIMIT 1");
            $poiMatchStmt->execute([$poId, $productId]);
            $poiMatch = $poiMatchStmt->fetch();

            $subs = $this->fetchEffectiveSubAssembliesForItem([
                'po_item_id' => $poiMatch ? intval($poiMatch['id']) : 0,
                'product_id' => $productId,
                'quantity' => $targetQty,
                'ordered_qty' => $poiMatch ? floatval($poiMatch['quantity']) : $targetQty
            ]);

            $updateSubStock = $this->db->prepare("UPDATE products SET current_stock = current_stock - ? WHERE id = ?");
            foreach ($subs as $sub) {
                $needed = floatval($sub['effective_required']);
                if ($sub['current_stock'] < $needed) {
                    throw new Exception("Insufficient stock for sub-product: {$sub['name']} (Required: {$needed}, Current Stock: {$sub['current_stock']})");
                }
                $updateSubStock->execute([$needed, $sub['sub_product_id']]);
            }

            // 2. Deduct required raw materials from inventory
            $bomStmt = $this->db->prepare("
                SELECT pb.raw_material_id, pb.quantity_required, rm.current_stock, rm.name
                FROM product_boms pb
                JOIN raw_materials rm ON pb.raw_material_id = rm.id
                WHERE pb.product_id = ?
            ");
            $bomStmt->execute([$productId]);
            $boms = $bomStmt->fetchAll();

            $updateStock = $this->db->prepare("UPDATE raw_materials SET current_stock = current_stock - ? WHERE id = ?");
            foreach ($boms as $bom) {
                $needed = $bom['quantity_required'] * $targetQty;
                if ($bom['current_stock'] < $needed) {
                    throw new Exception("Insufficient stock for raw material: {$bom['name']} (Required: {$needed}, Current Stock: {$bom['current_stock']})");
                }
                $updateStock->execute([$needed, $bom['raw_material_id']]);
            }

            // Create work order
            $stmt = $this->db->prepare("
                INSERT INTO work_orders (work_order_number, po_id, product_id, target_quantity, current_level, status, material_status, start_date)
                VALUES (?, ?, ?, ?, 1, 'in_progress', 'full', CURDATE())
            ");
            $stmt->execute([$woNumber, $poId, $productId, $targetQty]);
            $woId = $this->db->lastInsertId();

            // 5 Sequential Manufacturing Stages definition
            $stageNames = [
                1 => ['name' => 'Level 1: Raw Material Sizing & Pre-Treatment', 'desc' => 'High-precision cutting, CNC sizing, and surface decontamination'],
                2 => ['name' => 'Level 2: Primary Component Machining & Coil/Core Prep', 'desc' => 'Forming, turning, coil winding, and core insulation'],
                3 => ['name' => 'Level 3: Sub-Assembly & Thermal/Surface Processing', 'desc' => 'Precision alignment, bonding, dynamic balancing, and protective coating'],
                4 => ['name' => 'Level 4: Final Mechanical & Electronic Assembly', 'desc' => 'Bearing press-fit, sensor/PCB installation, and structural torque fastening'],
                5 => ['name' => 'Level 5: Full Load Testing, Burn-in & Packaging', 'desc' => 'Electrical load test, vibration benchmark, laser marking & sealed packaging']
            ];

            $stageStmt = $this->db->prepare("
                INSERT INTO manufacturing_stages (work_order_id, level_number, stage_name, description, status, started_at, operator_name)
                VALUES (?, ?, ?, ?, ?, ?, ?)
            ");

            for ($lvl = 1; $lvl <= 5; $lvl++) {
                $status = ($lvl === 1) ? 'in_progress' : 'pending';
                $startedAt = ($lvl === 1) ? date('Y-m-d H:i:s') : null;
                $operator = ($lvl === 1) ? ($b['operator_name'] ?? 'Production Line Tech A') : null;

                $stageStmt->execute([
                    $woId,
                    $lvl,
                    $stageNames[$lvl]['name'],
                    $stageNames[$lvl]['desc'],
                    $status,
                    $startedAt,
                    $operator
                ]);
            }

            // Initialize 5-level tracking for the End Product (sub-materials are consumed above; 5-level QC tracks End Product)
            $compIns = $this->db->prepare("
                INSERT INTO work_order_components
                (work_order_id, product_id, item_type, role_notes, target_quantity, passed_quantity, rejected_quantity, current_level, status)
                VALUES (?, ?, ?, ?, ?, 0, 0, 1, 'in_progress')
            ");
            $compIns->execute([$woId, $productId, 'finished_good', 'End Product', $targetQty]);
            WorkOrderStageTracker::seedStagesForComponent($this->db, $woId, $this->db->lastInsertId(), $targetQty);

            // Update PO status to in_production
            $this->db->prepare("UPDATE purchase_orders SET status = 'in_production' WHERE id = ?")->execute([$poId]);

            $this->db->commit();
            Audit::log($this->db, 'manufacturing', 'start', 'WorkOrder', $woNumber, "Started 5-stage manufacturing work order {$woNumber} for PO ID {$poId}. Target: {$targetQty} units. Reserved raw materials from warehouse.");

            Response::success("Work Order started successfully with 5-stage manufacturing lifecycle and raw materials reserved from inventory!", [
                "id" => $woId,
                "work_order_number" => $woNumber,
                "current_level" => 1
            ], 201);
        } catch (Exception $e) {
            $this->db->rollBack();
            Response::error($e->getMessage());
        }
    }

    /**
     * Production Command Dashboard: Full order completion, partial progress, 5-level WIP & QC throughput analytics
     */
    public function getProductionDashboard() {
        $sanitizeDate = function ($val) {
            if (!is_string($val)) return null;
            $val = trim($val);
            return preg_match('/^\d{4}-\d{2}-\d{2}$/', $val) ? $val : null;
        };

        $fromDate = $sanitizeDate($_GET['from_date'] ?? null);
        $toDate = $sanitizeDate($_GET['to_date'] ?? null);

        $poWhere = [];
        $poParams = [];
        if ($fromDate) {
            $poWhere[] = "DATE(po.po_date) >= ?";
            $poParams[] = $fromDate;
        }
        if ($toDate) {
            $poWhere[] = "DATE(po.po_date) <= ?";
            $poParams[] = $toDate;
        }
        $poWhereSql = empty($poWhere) ? '' : (' WHERE ' . implode(' AND ', $poWhere));

        $poStmt = $this->db->prepare("
            SELECT po.id, po.po_number, po.customer_po_reference, po.po_date, po.delivery_deadline,
                   po.total_amount, po.status, c.company_name as customer_name,
                   DATEDIFF(po.delivery_deadline, CURDATE()) as days_left
            FROM purchase_orders po
            JOIN customers c ON po.customer_id = c.id
            {$poWhereSql}
            ORDER BY po.id DESC
        ");
        $poStmt->execute($poParams);
        $pos = $poStmt->fetchAll();

        $poIds = array_map(function ($r) { return intval($r['id']); }, $pos);
        $itemsByPo = [];
        $wosByPo = [];
        $stagesByWo = [];
        $dispatchesByWo = [];
        $dispatchesByPo = [];
        $pendingReqByPo = [];

        if (!empty($poIds)) {
            $inList = implode(',', $poIds);

            // PO Line Items
            $itemRows = $this->db->query("
                SELECT poi.id, poi.po_id, poi.product_id, poi.quantity, poi.total_price,
                       p.name as product_name, p.sku as product_sku, p.uom, p.category
                FROM purchase_order_items poi
                JOIN products p ON poi.product_id = p.id
                WHERE poi.po_id IN ({$inList})
                ORDER BY poi.id ASC
            ")->fetchAll();
            foreach ($itemRows as $ir) {
                $itemsByPo[intval($ir['po_id'])][] = $ir;
            }

            // Work Orders
            $woRows = $this->db->query("
                SELECT wo.*, p.name as product_name, p.sku as product_sku, p.uom
                FROM work_orders wo
                JOIN products p ON wo.product_id = p.id
                WHERE wo.po_id IN ({$inList})
                ORDER BY wo.id DESC
            ")->fetchAll();

            $woIds = array_map(function ($w) { return intval($w['id']); }, $woRows);
            if (!empty($woIds)) {
                $woIn = implode(',', $woIds);
                $stRows = $this->db->query("
                    SELECT wocs.work_order_id, wocs.level_number, wocs.pending_qty, wocs.rework_qty, wocs.passed_qty
                    FROM work_order_component_stages wocs
                    JOIN work_order_components woc ON wocs.component_id = woc.id
                    WHERE wocs.work_order_id IN ({$woIn}) AND woc.item_type = 'finished_good'
                ")->fetchAll();
                foreach ($stRows as $sr) {
                    $wid = intval($sr['work_order_id']);
                    $lvl = intval($sr['level_number']);
                    if (!isset($stagesByWo[$wid][$lvl])) {
                        $stagesByWo[$wid][$lvl] = ['pending_qty' => 0, 'rework_qty' => 0, 'passed_qty' => 0];
                    }
                    $stagesByWo[$wid][$lvl]['pending_qty'] += intval($sr['pending_qty']);
                    $stagesByWo[$wid][$lvl]['rework_qty'] += intval($sr['rework_qty']);
                    $stagesByWo[$wid][$lvl]['passed_qty'] += intval($sr['passed_qty']);
                }
            }

            // Dispatches
            $dispRows = $this->db->query("
                SELECT id, po_id, work_order_id, status
                FROM dispatches
                WHERE po_id IN ({$inList}) AND status != 'returned'
            ")->fetchAll();
            foreach ($dispRows as $dr) {
                $dispatchesByPo[intval($dr['po_id'])][] = $dr;
                if (!empty($dr['work_order_id'])) {
                    $dispatchesByWo[intval($dr['work_order_id'])] = $dr['status'];
                }
            }

            // Pending Requisitions
            $reqRows = $this->db->query("
                SELECT po_id, COUNT(*) as cnt
                FROM material_requisitions
                WHERE po_id IN ({$inList}) AND status IN ('pending_purchase', 'partially_fulfilled')
                GROUP BY po_id
            ")->fetchAll();
            foreach ($reqRows as $rr) {
                $pendingReqByPo[intval($rr['po_id'])] = intval($rr['cnt']);
            }

            foreach ($woRows as $wo) {
                $wosByPo[intval($wo['po_id'])][] = $wo;
            }
        }

        // Global level WIP accumulator (L1..L5)
        $levelWip = [];
        for ($l = 1; $l <= 5; $l++) {
            $levelWip[$l] = ['level' => $l, 'pending_qty' => 0, 'rework_qty' => 0, 'passed_qty' => 0];
        }

        $productAgg = [];
        $allWorkOrdersList = [];
        $ordersOut = [];

        $summary = [
            'total_orders' => 0,
            'completed_orders' => 0,
            'partial_orders' => 0,
            'in_progress_orders' => 0,
            'pending_orders' => 0,
            'cancelled_orders' => 0,
            'overdue_orders' => 0,
            'due_7d_orders' => 0,
            'total_ordered_units' => 0.0,
            'total_launched_units' => 0.0,
            'total_unlaunched_units' => 0.0,
            'total_completed_units' => 0.0,
            'total_wip_units' => 0.0,
            'total_rework_units' => 0.0,
            'total_dispatched_units' => 0.0,
            'overall_completion_pct' => 0.0,
            'overall_floor_progress_pct' => 0.0,
            'total_work_orders' => 0,
            'wo_completed' => 0,
            'wo_in_progress' => 0,
            'wo_partial_split' => 0,
            'wo_on_hold' => 0,
            'pending_requisitions' => 0
        ];

        $totalPassedStepsAllOrders = 0.0;

        foreach ($pos as $po) {
            $poId = intval($po['id']);
            $poItems = $itemsByPo[$poId] ?? [];
            $poWos = $wosByPo[$poId] ?? [];
            $isCancelled = ($po['status'] === 'cancelled');

            $orderedUnits = 0.0;
            $itemLaunchedMap = [];
            $itemCompletedMap = [];
            $itemReworkMap = [];

            foreach ($poItems as $it) {
                $orderedUnits += floatval($it['quantity']);
            }

            $poLevels = [];
            for ($l = 1; $l <= 5; $l++) {
                $poLevels[$l] = ['pending_qty' => 0, 'rework_qty' => 0, 'passed_qty' => 0];
            }

            $launchedUnits = 0.0;
            $completedUnits = 0.0;
            $reworkUnits = 0.0;
            $dispatchedUnits = 0.0;
            $passedStageSteps = 0.0;
            $formattedWos = [];

            foreach ($poWos as $wo) {
                $wid = intval($wo['id']);
                $pid = intval($wo['product_id']);
                $targetQty = floatval($wo['target_quantity']);
                $woCompleted = ($wo['status'] === 'completed' && floatval($wo['completed_quantity']) <= 0)
                    ? $targetQty
                    : floatval($wo['completed_quantity']);
                $launchedUnits += $targetQty;
                $completedUnits += $woCompleted;

                $itemLaunchedMap[$pid] = ($itemLaunchedMap[$pid] ?? 0.0) + $targetQty;
                $itemCompletedMap[$pid] = ($itemCompletedMap[$pid] ?? 0.0) + $woCompleted;

                if (isset($dispatchesByWo[$wid])) {
                    $dispatchedUnits += $woCompleted;
                }

                // Stage distribution (fallback to current_level if stages not seeded yet)
                $dist = [];
                $woRework = 0;
                $woPassedSteps = 0;
                $activeLevelsCount = 0;

                if (isset($stagesByWo[$wid])) {
                    for ($l = 1; $l <= 5; $l++) {
                        $row = $stagesByWo[$wid][$l] ?? ['pending_qty' => 0, 'rework_qty' => 0, 'passed_qty' => 0];
                        $dist[$l] = $row;
                        $poLevels[$l]['pending_qty'] += $row['pending_qty'];
                        $poLevels[$l]['rework_qty'] += $row['rework_qty'];
                        $poLevels[$l]['passed_qty'] += $row['passed_qty'];
                        $levelWip[$l]['pending_qty'] += $row['pending_qty'];
                        $levelWip[$l]['rework_qty'] += $row['rework_qty'];
                        $levelWip[$l]['passed_qty'] += $row['passed_qty'];
                        $woRework += $row['rework_qty'];
                        $woPassedSteps += $row['passed_qty'];
                        if (($row['pending_qty'] + $row['rework_qty']) > 0) {
                            $activeLevelsCount++;
                        }
                    }
                } else {
                    $curLvl = max(1, min(5, intval($wo['current_level'])));
                    $remQty = max(0, intval($targetQty - $woCompleted));
                    for ($l = 1; $l <= 5; $l++) {
                        $pQty = ($wo['status'] !== 'completed' && $l === $curLvl) ? $remQty : 0;
                        $pasQty = ($wo['status'] === 'completed' || $l < $curLvl) ? intval($targetQty) : intval($woCompleted);
                        $row = ['pending_qty' => $pQty, 'rework_qty' => 0, 'passed_qty' => $pasQty];
                        $dist[$l] = $row;
                        $poLevels[$l]['pending_qty'] += $pQty;
                        $poLevels[$l]['passed_qty'] += $pasQty;
                        $levelWip[$l]['pending_qty'] += $pQty;
                        $levelWip[$l]['passed_qty'] += $pasQty;
                        $woPassedSteps += $pasQty;
                    }
                    if ($remQty > 0) $activeLevelsCount = 1;
                }

                $reworkUnits += $woRework;
                $itemReworkMap[$pid] = ($itemReworkMap[$pid] ?? 0.0) + $woRework;
                $passedStageSteps += $woPassedSteps;

                $woCompPct = $targetQty > 0 ? round(min(100.0, ($woCompleted / $targetQty) * 100.0), 1) : 0.0;
                $woFloorPct = $targetQty > 0 ? round(min(100.0, ($woPassedSteps / ($targetQty * 5.0)) * 100.0), 1) : 0.0;
                $isPartialSplit = ($wo['status'] !== 'completed') && ($activeLevelsCount > 1 || ($woCompleted > 0 && $woCompleted < $targetQty) || $woPassedSteps > 0);

                $woEntry = [
                    'id' => $wid,
                    'work_order_number' => $wo['work_order_number'],
                    'po_id' => $poId,
                    'po_number' => $po['po_number'],
                    'customer_name' => $po['customer_name'],
                    'product_id' => $pid,
                    'product_name' => $wo['product_name'],
                    'product_sku' => $wo['product_sku'],
                    'uom' => $wo['uom'],
                    'target_quantity' => intval($targetQty),
                    'completed_quantity' => intval($woCompleted),
                    'rejected_quantity' => intval($wo['rejected_quantity']),
                    'rework_units' => $woRework,
                    'current_level' => intval($wo['current_level']),
                    'status' => $wo['status'],
                    'start_date' => $wo['start_date'],
                    'completion_date' => $wo['completion_date'],
                    'completion_pct' => $woCompPct,
                    'floor_progress_pct' => $woFloorPct,
                    'is_partial_split' => $isPartialSplit,
                    'dispatch_status' => $dispatchesByWo[$wid] ?? null,
                    'stage_distribution' => $dist
                ];

                $formattedWos[] = $woEntry;
                $allWorkOrdersList[] = $woEntry;

                $summary['total_work_orders']++;
                if ($wo['status'] === 'completed') {
                    $summary['wo_completed']++;
                } elseif (in_array($wo['status'], ['on_hold', 'failed'], true)) {
                    $summary['wo_on_hold']++;
                } else {
                    $summary['wo_in_progress']++;
                }
                if ($isPartialSplit) {
                    $summary['wo_partial_split']++;
                }
            }

            $unlaunchedUnits = max(0.0, $orderedUnits - $launchedUnits);
            $wipUnits = max(0.0, $launchedUnits - $completedUnits);
            $completionPct = $orderedUnits > 0 ? round(min(100.0, ($completedUnits / $orderedUnits) * 100.0), 1) : 0.0;
            $floorProgressPct = $orderedUnits > 0 ? round(min(100.0, ($passedStageSteps / ($orderedUnits * 5.0)) * 100.0), 1) : 0.0;

            if ($isCancelled) {
                $completionState = 'cancelled';
            } elseif (($orderedUnits > 0 && $completedUnits >= $orderedUnits) || $po['status'] === 'completed') {
                $completionState = 'completed';
            } elseif ($completedUnits > 0 || $passedStageSteps > 0 || ($launchedUnits > 0 && $launchedUnits < $orderedUnits)) {
                $completionState = 'partial';
            } elseif ($launchedUnits > 0) {
                $completionState = 'in_progress';
            } else {
                $completionState = 'pending';
            }

            $daysLeft = intval($po['days_left']);
            $isOverdue = !in_array($completionState, ['completed', 'cancelled'], true) && $daysLeft < 0;
            $isDue7d = !in_array($completionState, ['completed', 'cancelled'], true) && $daysLeft >= 0 && $daysLeft <= 7;

            $formattedItems = [];
            foreach ($poItems as $it) {
                $pid = intval($it['product_id']);
                $ordQ = floatval($it['quantity']);
                $lnchQ = min($ordQ, $itemLaunchedMap[$pid] ?? 0.0);
                $compQ = min($ordQ, $itemCompletedMap[$pid] ?? 0.0);
                $remQ = max(0.0, $ordQ - ($itemLaunchedMap[$pid] ?? 0.0));
                $formattedItems[] = [
                    'id' => intval($it['id']),
                    'product_id' => $pid,
                    'product_name' => $it['product_name'],
                    'product_sku' => $it['product_sku'],
                    'uom' => $it['uom'],
                    'ordered_qty' => $ordQ,
                    'launched_qty' => $itemLaunchedMap[$pid] ?? 0.0,
                    'completed_qty' => $itemCompletedMap[$pid] ?? 0.0,
                    'remaining_to_launch' => $remQ,
                    'rework_units' => $itemReworkMap[$pid] ?? 0.0,
                    'completion_pct' => $ordQ > 0 ? round(min(100.0, ($compQ / $ordQ) * 100.0), 1) : 0.0
                ];

                if (!$isCancelled) {
                    if (!isset($productAgg[$pid])) {
                        $productAgg[$pid] = [
                            'product_id' => $pid,
                            'sku' => $it['product_sku'],
                            'name' => $it['product_name'],
                            'uom' => $it['uom'],
                            'ordered_units' => 0.0,
                            'launched_units' => 0.0,
                            'completed_units' => 0.0,
                            'wip_units' => 0.0,
                            'pending_launch_units' => 0.0,
                            'order_count' => 0
                        ];
                    }
                    $productAgg[$pid]['ordered_units'] += $ordQ;
                    $productAgg[$pid]['launched_units'] += $lnchQ;
                    $productAgg[$pid]['completed_units'] += $compQ;
                    $productAgg[$pid]['wip_units'] += max(0.0, $lnchQ - $compQ);
                    $productAgg[$pid]['pending_launch_units'] += $remQ;
                    $productAgg[$pid]['order_count']++;
                }
            }

            $pendingReqsForPo = $pendingReqByPo[$poId] ?? 0;

            $ordersOut[] = [
                'po_id' => $poId,
                'po_number' => $po['po_number'],
                'customer_po_reference' => $po['customer_po_reference'],
                'customer_name' => $po['customer_name'],
                'po_date' => $po['po_date'],
                'delivery_deadline' => $po['delivery_deadline'],
                'days_left' => $daysLeft,
                'po_status' => $po['status'],
                'total_amount' => floatval($po['total_amount']),
                'ordered_units' => $orderedUnits,
                'launched_units' => $launchedUnits,
                'unlaunched_units' => $unlaunchedUnits,
                'completed_units' => $completedUnits,
                'wip_units' => $wipUnits,
                'rework_units' => $reworkUnits,
                'dispatched_units' => $dispatchedUnits,
                'completion_pct' => $completionPct,
                'floor_progress_pct' => $floorProgressPct,
                'completion_state' => $completionState,
                'is_overdue' => $isOverdue,
                'is_due_7d' => $isDue7d,
                'pending_requisitions' => $pendingReqsForPo,
                'level_breakdown' => $poLevels,
                'items' => $formattedItems,
                'work_orders' => $formattedWos
            ];

            $summary['total_orders']++;
            if ($completionState === 'completed') $summary['completed_orders']++;
            elseif ($completionState === 'partial') $summary['partial_orders']++;
            elseif ($completionState === 'in_progress') $summary['in_progress_orders']++;
            elseif ($completionState === 'pending') $summary['pending_orders']++;
            elseif ($completionState === 'cancelled') $summary['cancelled_orders']++;

            if ($isOverdue) $summary['overdue_orders']++;
            if ($isDue7d) $summary['due_7d_orders']++;

            if (!$isCancelled) {
                $summary['total_ordered_units'] += $orderedUnits;
                $summary['total_launched_units'] += $launchedUnits;
                $summary['total_unlaunched_units'] += $unlaunchedUnits;
                $summary['total_completed_units'] += $completedUnits;
                $summary['total_wip_units'] += $wipUnits;
                $summary['total_rework_units'] += $reworkUnits;
                $summary['total_dispatched_units'] += $dispatchedUnits;
                $totalPassedStepsAllOrders += $passedStageSteps;
                $summary['pending_requisitions'] += $pendingReqsForPo;
            }
        }

        if ($summary['total_ordered_units'] > 0) {
            $summary['overall_completion_pct'] = round(min(100.0, ($summary['total_completed_units'] / $summary['total_ordered_units']) * 100.0), 1);
            $summary['overall_floor_progress_pct'] = round(min(100.0, ($totalPassedStepsAllOrders / ($summary['total_ordered_units'] * 5.0)) * 100.0), 1);
        }

        // Daily QC & Production Throughput Trend
        $qcWhere = [];
        $qcParams = [];
        if ($fromDate) {
            $qcWhere[] = "DATE(inspection_date) >= ?";
            $qcParams[] = $fromDate;
        }
        if ($toDate) {
            $qcWhere[] = "DATE(inspection_date) <= ?";
            $qcParams[] = $toDate;
        }
        $qcWhereSql = empty($qcWhere) ? '' : (' WHERE ' . implode(' AND ', $qcWhere));

        $qcTrendStmt = $this->db->prepare("
            SELECT DATE(inspection_date) as dt,
                   COUNT(*) as inspection_count,
                   COALESCE(SUM(passed_qty), 0) as passed_units,
                   COALESCE(SUM(rejected_qty), 0) as rejected_units
            FROM quality_inspections
            {$qcWhereSql}
            GROUP BY DATE(inspection_date)
            ORDER BY dt ASC
        ");
        $qcTrendStmt->execute($qcParams);
        $qcTrendRows = $qcTrendStmt->fetchAll();

        $qcAggStmt = $this->db->prepare("
            SELECT COUNT(*) as total_inspections,
                   SUM(CASE WHEN qc_status='passed' THEN 1 ELSE 0 END) as passed_count,
                   SUM(CASE WHEN qc_status='rework' THEN 1 ELSE 0 END) as rework_count,
                   SUM(CASE WHEN qc_status='failed' THEN 1 ELSE 0 END) as failed_count,
                   COALESCE(SUM(passed_qty), 0) as passed_units,
                   COALESCE(SUM(rejected_qty), 0) as rejected_units
            FROM quality_inspections
            {$qcWhereSql}
        ");
        $qcAggStmt->execute($qcParams);
        $qcAgg = $qcAggStmt->fetch() ?: [];
        $qcPassedU = intval($qcAgg['passed_units'] ?? 0);
        $qcRejU = intval($qcAgg['rejected_units'] ?? 0);
        $qcTotalU = $qcPassedU + $qcRejU;
        $summary['qc_total_inspections'] = intval($qcAgg['total_inspections'] ?? 0);
        $summary['qc_passed_units'] = $qcPassedU;
        $summary['qc_rejected_units'] = $qcRejU;
        $summary['qc_unit_yield_pct'] = $qcTotalU > 0 ? round(($qcPassedU / $qcTotalU) * 100.0, 1) : 100.0;

        // Sort product breakdown by ordered_units descending
        $productBreakdown = array_values($productAgg);
        usort($productBreakdown, function ($a, $b) {
            return $b['ordered_units'] <=> $a['ordered_units'];
        });

        Response::success("Production dashboard fetched", [
            'date_range' => ['from_date' => $fromDate, 'to_date' => $toDate],
            'summary' => $summary,
            'level_wip' => array_values($levelWip),
            'daily_throughput' => $qcTrendRows,
            'product_breakdown' => array_slice($productBreakdown, 0, 12),
            'orders' => $ordersOut,
            'work_orders' => $allWorkOrdersList
        ]);
    }
}
