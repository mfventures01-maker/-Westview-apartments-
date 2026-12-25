/**
 * HOEOS Engine 02: Configurable Menu & Catalogue + Admin Menu Management
 *
 * Strictly isolated from Engine 01 (QR Resolution).
 * - Department-isolated cache keys (menu:FOOD, menu:DRINKS, departments:public).
 * - Independent publication & availability states:
 *   published_available | published_unavailable | unpublished | archived
 * - Unpublished and archived items never appear in public catalogue results.
 * - All mutations use mutex locking, strict reference validation, audit logging,
 *   cache invalidation, and persistence read-back verification.
 */
import type {
  AuditLogEntry,
  CatalogueOverview,
  MenuCategory,
  MenuDepartment,
  MenuItem,
  MenuItemExtra,
  MenuItemVariant,
  PublicationState,
  PublicCatalogueResponse,
  PublicMenuItemView,
  StaffUserPublic,
} from '../src/types/hoeos.ts';
import {
  appendAuditLog,
  mutationLock,
  readWorkbook,
  writeWorkbookAtomic,
} from './sheetsAdapter.ts';
import {
  IsolatedTtlCache,
  generateId,
  isValidMediaUrl,
  sanitizeSlug,
} from './utils.ts';

const VALID_PUBLICATION_STATES = new Set<PublicationState>([
  'published_available',
  'published_unavailable',
  'unpublished',
  'archived',
]);

const VALID_CAT_STATUSES = new Set<MenuCategory['publicationStatus']>([
  'published',
  'unpublished',
  'archived',
]);

const menuCache = new IsolatedTtlCache(60_000);

export function invalidateMenuCache(deptCode?: string): void {
  menuCache.invalidatePrefix('departments:public');
  if (deptCode) {
    menuCache.invalidatePrefix(`dept:${deptCode.toUpperCase()}`);
  } else {
    menuCache.invalidatePrefix('dept:');
  }
}

// ============================================================
// PUBLIC READ-ONLY CATALOGUE OPERATIONS
// ============================================================

export function getPublicDepartments(): { data: MenuDepartment[]; cacheHit: boolean } {
  const key = 'departments:public';
  const cached = menuCache.get<MenuDepartment[]>(key);
  if (cached) return { data: cached, cacheHit: true };

  const wb = readWorkbook();
  const active = wb.DEPARTMENTS.filter((d) => d.active).sort(
    (a, b) => a.displayOrder - b.displayOrder
  );
  menuCache.set(key, active);
  return { data: active, cacheHit: false };
}

export function getPublicCatalogue(
  departmentCode: string,
  options?: { categorySlug?: string; search?: string; availableOnly?: boolean }
): { data: PublicCatalogueResponse | null; cacheHit: boolean } {
  const normalizedCode = departmentCode.trim().toUpperCase();
  const baseKey = `dept:${normalizedCode}`;

  let basePayload = menuCache.get<PublicCatalogueResponse>(baseKey);
  let cacheHit = Boolean(basePayload);

  if (!basePayload) {
    const wb = readWorkbook();
    const dept = wb.DEPARTMENTS.find(
      (d) => d.code.toUpperCase() === normalizedCode && d.active
    );
    if (!dept) {
      return { data: null, cacheHit: false };
    }

    const categories = wb.CATEGORIES.filter(
      (c) => c.departmentId === dept.departmentId && c.publicationStatus === 'published'
    ).sort((a, b) => a.displayOrder - b.displayOrder);

    const categoryMap = new Map(categories.map((c) => [c.categoryId, c]));

    const items: PublicMenuItemView[] = wb.MENU_ITEMS.filter(
      (item) =>
        item.departmentId === dept.departmentId &&
        categoryMap.has(item.categoryId) &&
        (item.publicationState === 'published_available' ||
          item.publicationState === 'published_unavailable')
    )
      .sort((a, b) => a.displayOrder - b.displayOrder)
      .map((item) => ({
        ...item,
        variants: wb.VARIANTS.filter((v) => v.itemId === item.itemId),
        extras: wb.EXTRAS.filter((e) => e.itemId === item.itemId),
        isAvailable: item.publicationState === 'published_available',
        categoryName: categoryMap.get(item.categoryId)?.name ?? '',
        departmentCode: dept.code,
      }));

    basePayload = {
      department: dept,
      categories,
      items,
      totalPublishedItems: items.length,
    };
    menuCache.set(baseKey, basePayload);
    cacheHit = false;
  }

  let filteredItems = basePayload.items;

  if (options?.categorySlug && options.categorySlug !== 'all') {
    const slug = options.categorySlug.trim().toLowerCase();
    const targetCat = basePayload.categories.find(
      (c) => c.slug.toLowerCase() === slug || c.categoryId.toLowerCase() === slug
    );
    filteredItems = targetCat
      ? filteredItems.filter((item) => item.categoryId === targetCat.categoryId)
      : [];
  }

  if (options?.availableOnly) {
    filteredItems = filteredItems.filter((item) => item.isAvailable);
  }

  if (options?.search && options.search.trim()) {
    const q = options.search.trim().toLowerCase();
    filteredItems = filteredItems.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.categoryName.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q)
    );
  }

  return {
    data: {
      department: basePayload.department,
      categories: basePayload.categories,
      items: filteredItems,
      totalPublishedItems: basePayload.totalPublishedItems,
    },
    cacheHit,
  };
}

export function getPublicItemById(itemId: string): PublicMenuItemView | null {
  const wb = readWorkbook();
  const item = wb.MENU_ITEMS.find((i) => i.itemId === itemId);
  if (!item) return null;
  if (
    item.publicationState !== 'published_available' &&
    item.publicationState !== 'published_unavailable'
  ) {
    return null;
  }
  const dept = wb.DEPARTMENTS.find((d) => d.departmentId === item.departmentId && d.active);
  const cat = wb.CATEGORIES.find(
    (c) => c.categoryId === item.categoryId && c.publicationStatus === 'published'
  );
  if (!dept || !cat) return null;

  return {
    ...item,
    variants: wb.VARIANTS.filter((v) => v.itemId === item.itemId),
    extras: wb.EXTRAS.filter((e) => e.itemId === item.itemId),
    isAvailable: item.publicationState === 'published_available',
    categoryName: cat.name,
    departmentCode: dept.code,
  };
}

// ============================================================
// STAFF ADMIN OVERVIEW & AUDIT
// ============================================================

export function adminGetOverview(): CatalogueOverview {
  const wb = readWorkbook();
  return {
    totalDepartments: wb.DEPARTMENTS.length,
    activeDepartments: wb.DEPARTMENTS.filter((d) => d.active).length,
    totalCategories: wb.CATEGORIES.length,
    publishedCategories: wb.CATEGORIES.filter((c) => c.publicationStatus === 'published').length,
    archivedCategories: wb.CATEGORIES.filter((c) => c.publicationStatus === 'archived').length,
    totalMenuItems: wb.MENU_ITEMS.length,
    publishedAvailableItems: wb.MENU_ITEMS.filter(
      (i) => i.publicationState === 'published_available'
    ).length,
    publishedUnavailableItems: wb.MENU_ITEMS.filter(
      (i) => i.publicationState === 'published_unavailable'
    ).length,
    unpublishedItems: wb.MENU_ITEMS.filter((i) => i.publicationState === 'unpublished').length,
    archivedItems: wb.MENU_ITEMS.filter((i) => i.publicationState === 'archived').length,
  };
}

export function adminGetAuditLogs(): AuditLogEntry[] {
  const wb = readWorkbook();
  return wb.AUDIT_LOGS.slice(0, 150);
}

// ============================================================
// DEPARTMENT MANAGEMENT
// ============================================================

export function adminListDepartments(): MenuDepartment[] {
  const wb = readWorkbook();
  return [...wb.DEPARTMENTS].sort((a, b) => a.displayOrder - b.displayOrder);
}

export async function adminCreateDepartment(
  input: { code?: unknown; name?: unknown; description?: unknown; active?: unknown; displayOrder?: unknown },
  actor: StaffUserPublic
): Promise<{ department: MenuDepartment; readBackVerified: boolean }> {
  return mutationLock.runExclusive(async () => {
    const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!code || !/^[A-Z0-9_-]{2,24}$/.test(code)) {
      throw new Error('Department code must be 2-24 uppercase letters, numbers, hyphens, or underscores.');
    }
    if (!name) throw new Error('Department name is required.');

    const wb = readWorkbook();
    if (wb.DEPARTMENTS.some((d) => d.code.toUpperCase() === code)) {
      throw new Error(`Department code "${code}" already exists.`);
    }

    const now = new Date().toISOString();
    const department: MenuDepartment = {
      departmentId: `DEPT-${code}`,
      code,
      name: name.slice(0, 80),
      description: typeof input.description === 'string' ? input.description.trim().slice(0, 400) : '',
      active: typeof input.active === 'boolean' ? input.active : true,
      displayOrder:
        typeof input.displayOrder === 'number' && Number.isFinite(input.displayOrder)
          ? Math.round(input.displayOrder)
          : wb.DEPARTMENTS.length + 1,
      updatedAt: now,
    };

    wb.DEPARTMENTS.push(department);
    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine02_menu',
      action: 'DEPARTMENT_CREATE',
      targetId: department.departmentId,
      summary: `Created department ${department.name} (${department.code})`,
    });

    writeWorkbookAtomic(wb);
    invalidateMenuCache();

    const verified = readWorkbook().DEPARTMENTS.find(
      (d) => d.departmentId === department.departmentId
    );
    if (!verified) throw new Error('Read-back verification failed after creating department.');
    return { department: verified, readBackVerified: true };
  });
}

export async function adminUpdateDepartment(
  departmentId: string,
  input: { name?: unknown; description?: unknown; active?: unknown; displayOrder?: unknown },
  actor: StaffUserPublic
): Promise<{ department: MenuDepartment; readBackVerified: boolean }> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const dept = wb.DEPARTMENTS.find((d) => d.departmentId === departmentId);
    if (!dept) throw new Error(`Department ${departmentId} not found.`);

    if (typeof input.name === 'string') {
      const trimmed = input.name.trim();
      if (!trimmed) throw new Error('Department name cannot be empty.');
      dept.name = trimmed.slice(0, 80);
    }
    if (typeof input.description === 'string') {
      dept.description = input.description.trim().slice(0, 400);
    }
    if (typeof input.active === 'boolean') {
      dept.active = input.active;
    }
    if (typeof input.displayOrder === 'number' && Number.isFinite(input.displayOrder)) {
      dept.displayOrder = Math.round(input.displayOrder);
    }
    const updatedAt = new Date().toISOString();
    dept.updatedAt = updatedAt;

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine02_menu',
      action: 'DEPARTMENT_UPDATE',
      targetId: departmentId,
      summary: `Updated department ${dept.name} (${dept.code})`,
    });

    writeWorkbookAtomic(wb);
    invalidateMenuCache(dept.code);

    const verified = readWorkbook().DEPARTMENTS.find((d) => d.departmentId === departmentId);
    if (!verified || verified.updatedAt !== updatedAt) {
      throw new Error('Read-back verification failed after updating department.');
    }
    return { department: verified, readBackVerified: true };
  });
}

// ============================================================
// CATEGORY MANAGEMENT
// ============================================================

export function adminListCategories(): MenuCategory[] {
  const wb = readWorkbook();
  return [...wb.CATEGORIES].sort((a, b) => a.displayOrder - b.displayOrder);
}

export async function adminCreateCategory(
  input: {
    departmentId?: unknown;
    name?: unknown;
    description?: unknown;
    imageUrl?: unknown;
    publicationStatus?: unknown;
    displayOrder?: unknown;
  },
  actor: StaffUserPublic
): Promise<{ category: MenuCategory; readBackVerified: boolean }> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const departmentId = typeof input.departmentId === 'string' ? input.departmentId.trim() : '';
    const dept = wb.DEPARTMENTS.find((d) => d.departmentId === departmentId);
    if (!dept) throw new Error('Referenced department does not exist.');

    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new Error('Category name is required.');

    const slug = sanitizeSlug(name);
    if (!slug) throw new Error('Category name must produce a valid slug.');

    const duplicate = wb.CATEGORIES.find(
      (c) =>
        c.departmentId === departmentId &&
        c.slug === slug &&
        c.publicationStatus !== 'archived'
    );
    if (duplicate) {
      throw new Error(`Category "${name}" already exists in ${dept.name}.`);
    }

    const imageUrl = typeof input.imageUrl === 'string' ? input.imageUrl.trim() : '';
    if (!isValidMediaUrl(imageUrl)) {
      throw new Error('Category image URL must be an https://, http://, or uploaded image path.');
    }

    const publicationStatus: MenuCategory['publicationStatus'] = VALID_CAT_STATUSES.has(
      input.publicationStatus as MenuCategory['publicationStatus']
    )
      ? (input.publicationStatus as MenuCategory['publicationStatus'])
      : 'published';

    const now = new Date().toISOString();
    const category: MenuCategory = {
      categoryId: generateId(`CAT-${dept.code}`),
      departmentId,
      slug,
      name: name.slice(0, 80),
      description: typeof input.description === 'string' ? input.description.trim().slice(0, 400) : '',
      imageUrl,
      publicationStatus,
      isSuggestedTemplate: false,
      displayOrder:
        typeof input.displayOrder === 'number' && Number.isFinite(input.displayOrder)
          ? Math.round(input.displayOrder)
          : wb.CATEGORIES.filter((c) => c.departmentId === departmentId).length + 1,
      updatedAt: now,
    };

    wb.CATEGORIES.push(category);
    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine02_menu',
      action: 'CATEGORY_CREATE',
      targetId: category.categoryId,
      summary: `Created category "${category.name}" in ${dept.code}`,
    });

    writeWorkbookAtomic(wb);
    invalidateMenuCache(dept.code);

    const verified = readWorkbook().CATEGORIES.find(
      (c) => c.categoryId === category.categoryId
    );
    if (!verified) throw new Error('Read-back verification failed after creating category.');
    return { category: verified, readBackVerified: true };
  });
}

export async function adminUpdateCategory(
  categoryId: string,
  input: {
    departmentId?: unknown;
    name?: unknown;
    description?: unknown;
    imageUrl?: unknown;
    publicationStatus?: unknown;
    displayOrder?: unknown;
  },
  actor: StaffUserPublic
): Promise<{ category: MenuCategory; readBackVerified: boolean }> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const cat = wb.CATEGORIES.find((c) => c.categoryId === categoryId);
    if (!cat) throw new Error(`Category ${categoryId} not found.`);

    const oldDept = wb.DEPARTMENTS.find((d) => d.departmentId === cat.departmentId);

    if (typeof input.departmentId === 'string' && input.departmentId.trim() !== cat.departmentId) {
      const targetDept = wb.DEPARTMENTS.find((d) => d.departmentId === input.departmentId);
      if (!targetDept) throw new Error('Target department does not exist.');
      cat.departmentId = targetDept.departmentId;
    }

    if (typeof input.name === 'string') {
      const name = input.name.trim();
      if (!name) throw new Error('Category name cannot be empty.');
      const nextSlug = sanitizeSlug(name);
      const duplicate = wb.CATEGORIES.find(
        (c) =>
          c.categoryId !== categoryId &&
          c.departmentId === cat.departmentId &&
          c.slug === nextSlug &&
          c.publicationStatus !== 'archived'
      );
      if (duplicate) throw new Error(`Another category named "${name}" already exists in this department.`);
      cat.name = name.slice(0, 80);
      cat.slug = nextSlug;
      cat.isSuggestedTemplate = false;
    }

    if (typeof input.description === 'string') {
      cat.description = input.description.trim().slice(0, 400);
    }

    if (typeof input.imageUrl === 'string') {
      const url = input.imageUrl.trim();
      if (!isValidMediaUrl(url)) {
        throw new Error('Category image URL must be an https://, http://, or uploaded image path.');
      }
      cat.imageUrl = url;
    }

    if (
      typeof input.publicationStatus === 'string' &&
      VALID_CAT_STATUSES.has(input.publicationStatus as MenuCategory['publicationStatus'])
    ) {
      cat.publicationStatus = input.publicationStatus as MenuCategory['publicationStatus'];
    }

    if (typeof input.displayOrder === 'number' && Number.isFinite(input.displayOrder)) {
      cat.displayOrder = Math.round(input.displayOrder);
    }

    const updatedAt = new Date().toISOString();
    cat.updatedAt = updatedAt;

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine02_menu',
      action: 'CATEGORY_UPDATE',
      targetId: categoryId,
      summary: `Updated category "${cat.name}"`,
    });

    writeWorkbookAtomic(wb);
    invalidateMenuCache(oldDept?.code);
    invalidateMenuCache();

    const verified = readWorkbook().CATEGORIES.find((c) => c.categoryId === categoryId);
    if (!verified || verified.updatedAt !== updatedAt) {
      throw new Error('Read-back verification failed after updating category.');
    }
    return { category: verified, readBackVerified: true };
  });
}

export async function adminArchiveCategory(
  categoryId: string,
  actor: StaffUserPublic
): Promise<{ category: MenuCategory; readBackVerified: boolean }> {
  return adminUpdateCategory(categoryId, { publicationStatus: 'archived' }, actor);
}

// ============================================================
// MENU ITEM MANAGEMENT
// ============================================================

export function adminListMenuItems(): MenuItem[] {
  const wb = readWorkbook();
  return wb.MENU_ITEMS.map((item) => ({
    ...item,
    variants: wb.VARIANTS.filter((v) => v.itemId === item.itemId),
    extras: wb.EXTRAS.filter((e) => e.itemId === item.itemId),
  })).sort((a, b) => a.displayOrder - b.displayOrder);
}

function sanitizeVariants(itemId: string, input: unknown): MenuItemVariant[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((v) => v as Record<string, unknown>)
    .filter((v) => v && typeof v.name === 'string' && v.name.trim())
    .slice(0, 20)
    .map((v) => ({
      variantId: typeof v.variantId === 'string' && v.variantId.trim() ? v.variantId : generateId('VAR'),
      itemId,
      name: String(v.name).trim().slice(0, 80),
      priceDelta: typeof v.priceDelta === 'number' && Number.isFinite(v.priceDelta) ? v.priceDelta : 0,
      available: typeof v.available === 'boolean' ? v.available : true,
    }));
}

function sanitizeExtras(itemId: string, input: unknown): MenuItemExtra[] {
  if (!Array.isArray(input)) return [];
  return input
    .map((e) => e as Record<string, unknown>)
    .filter((e) => e && typeof e.name === 'string' && e.name.trim())
    .slice(0, 20)
    .map((e) => ({
      extraId: typeof e.extraId === 'string' && e.extraId.trim() ? e.extraId : generateId('EXT'),
      itemId,
      name: String(e.name).trim().slice(0, 80),
      price: typeof e.price === 'number' && Number.isFinite(e.price) && e.price >= 0 ? e.price : 0,
      available: typeof e.available === 'boolean' ? e.available : true,
    }));
}

export interface MenuItemInput {
  name?: unknown;
  sku?: unknown;
  departmentId?: unknown;
  categoryId?: unknown;
  description?: unknown;
  price?: unknown;
  currency?: unknown;
  imageUrl?: unknown;
  altText?: unknown;
  publicationState?: unknown;
  displayOrder?: unknown;
  variants?: unknown;
  extras?: unknown;
}

export async function adminCreateMenuItem(
  input: MenuItemInput,
  actor: StaffUserPublic
): Promise<{ item: MenuItem; readBackVerified: boolean }> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();

    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name) throw new Error('Menu item name is required.');

    const departmentId = typeof input.departmentId === 'string' ? input.departmentId.trim() : '';
    const dept = wb.DEPARTMENTS.find((d) => d.departmentId === departmentId);
    if (!dept) throw new Error('Referenced department does not exist.');

    const categoryId = typeof input.categoryId === 'string' ? input.categoryId.trim() : '';
    const cat = wb.CATEGORIES.find(
      (c) => c.categoryId === categoryId && c.departmentId === departmentId
    );
    if (!cat) throw new Error('Referenced category does not belong to the selected department.');

    const price = Number(input.price);
    if (!Number.isFinite(price) || price < 0) {
      throw new Error('Price must be a valid non-negative number.');
    }

    const imageUrl = typeof input.imageUrl === 'string' ? input.imageUrl.trim() : '';
    if (!isValidMediaUrl(imageUrl)) {
      throw new Error('Image URL must be an https://, http://, or uploaded image path.');
    }

    const publicationState: PublicationState = VALID_PUBLICATION_STATES.has(
      input.publicationState as PublicationState
    )
      ? (input.publicationState as PublicationState)
      : 'unpublished';

    const itemId = generateId(`ITM-${dept.code}`);
    const now = new Date().toISOString();
    const variants = sanitizeVariants(itemId, input.variants);
    const extras = sanitizeExtras(itemId, input.extras);

    const item: MenuItem = {
      itemId,
      name: name.slice(0, 120),
      sku: typeof input.sku === 'string' ? input.sku.trim().slice(0, 48) : '',
      departmentId,
      categoryId,
      description:
        typeof input.description === 'string' ? input.description.trim().slice(0, 1000) : '',
      price,
      currency:
        typeof input.currency === 'string' && input.currency.trim()
          ? input.currency.trim().toUpperCase().slice(0, 8)
          : wb.APP_CONFIG.defaultCurrency || 'NGN',
      imageUrl,
      altText:
        typeof input.altText === 'string' && input.altText.trim()
          ? input.altText.trim().slice(0, 180)
          : name.slice(0, 120),
      publicationState,
      displayOrder:
        typeof input.displayOrder === 'number' && Number.isFinite(input.displayOrder)
          ? Math.round(input.displayOrder)
          : wb.MENU_ITEMS.filter((i) => i.departmentId === departmentId).length + 1,
      variants,
      extras,
      updatedAt: now,
    };

    wb.MENU_ITEMS.push(item);
    wb.VARIANTS.push(...variants);
    wb.EXTRAS.push(...extras);

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine02_menu',
      action: 'MENU_ITEM_CREATE',
      targetId: itemId,
      summary: `Created menu item "${item.name}" (${dept.code}) as ${publicationState}`,
    });

    writeWorkbookAtomic(wb);
    invalidateMenuCache(dept.code);

    const verifyWb = readWorkbook();
    const verified = verifyWb.MENU_ITEMS.find((i) => i.itemId === itemId);
    if (!verified) throw new Error('Persistence read-back verification failed after creating item.');
    return {
      item: {
        ...verified,
        variants: verifyWb.VARIANTS.filter((v) => v.itemId === itemId),
        extras: verifyWb.EXTRAS.filter((e) => e.itemId === itemId),
      },
      readBackVerified: true,
    };
  });
}

export async function adminUpdateMenuItem(
  itemId: string,
  input: MenuItemInput,
  actor: StaffUserPublic
): Promise<{ item: MenuItem; readBackVerified: boolean }> {
  return mutationLock.runExclusive(async () => {
    const wb = readWorkbook();
    const item = wb.MENU_ITEMS.find((i) => i.itemId === itemId);
    if (!item) throw new Error(`Menu item ${itemId} not found.`);

    const oldDept = wb.DEPARTMENTS.find((d) => d.departmentId === item.departmentId);

    const nextDepartmentId =
      typeof input.departmentId === 'string' && input.departmentId.trim()
        ? input.departmentId.trim()
        : item.departmentId;
    const dept = wb.DEPARTMENTS.find((d) => d.departmentId === nextDepartmentId);
    if (!dept) throw new Error('Referenced department does not exist.');

    const nextCategoryId =
      typeof input.categoryId === 'string' && input.categoryId.trim()
        ? input.categoryId.trim()
        : item.categoryId;
    const cat = wb.CATEGORIES.find(
      (c) => c.categoryId === nextCategoryId && c.departmentId === nextDepartmentId
    );
    if (!cat) {
      throw new Error('Referenced category does not belong to the selected department.');
    }

    item.departmentId = nextDepartmentId;
    item.categoryId = nextCategoryId;

    if (typeof input.name === 'string') {
      const name = input.name.trim();
      if (!name) throw new Error('Menu item name cannot be empty.');
      item.name = name.slice(0, 120);
    }
    if (typeof input.sku === 'string') {
      item.sku = input.sku.trim().slice(0, 48);
    }
    if (typeof input.description === 'string') {
      item.description = input.description.trim().slice(0, 1000);
    }
    if (input.price !== undefined) {
      const price = Number(input.price);
      if (!Number.isFinite(price) || price < 0) {
        throw new Error('Price must be a valid non-negative number.');
      }
      item.price = price;
    }
    if (typeof input.currency === 'string' && input.currency.trim()) {
      item.currency = input.currency.trim().toUpperCase().slice(0, 8);
    }
    if (typeof input.imageUrl === 'string') {
      const url = input.imageUrl.trim();
      if (!isValidMediaUrl(url)) {
        throw new Error('Image URL must be an https://, http://, or uploaded image path.');
      }
      item.imageUrl = url;
    }
    if (typeof input.altText === 'string') {
      item.altText = input.altText.trim().slice(0, 180);
    }
    if (
      typeof input.publicationState === 'string' &&
      VALID_PUBLICATION_STATES.has(input.publicationState as PublicationState)
    ) {
      item.publicationState = input.publicationState as PublicationState;
    }
    if (typeof input.displayOrder === 'number' && Number.isFinite(input.displayOrder)) {
      item.displayOrder = Math.round(input.displayOrder);
    }
    if (input.variants !== undefined) {
      const sanitized = sanitizeVariants(itemId, input.variants);
      wb.VARIANTS = wb.VARIANTS.filter((v) => v.itemId !== itemId).concat(sanitized);
      item.variants = sanitized;
    }
    if (input.extras !== undefined) {
      const sanitized = sanitizeExtras(itemId, input.extras);
      wb.EXTRAS = wb.EXTRAS.filter((e) => e.itemId !== itemId).concat(sanitized);
      item.extras = sanitized;
    }

    const updatedAt = new Date().toISOString();
    item.updatedAt = updatedAt;

    appendAuditLog(wb, {
      actorEmail: actor.email,
      actorRole: actor.role,
      engine: 'engine02_menu',
      action: 'MENU_ITEM_UPDATE',
      targetId: itemId,
      summary: `Updated "${item.name}" (${item.publicationState})`,
    });

    writeWorkbookAtomic(wb);
    invalidateMenuCache(oldDept?.code);
    invalidateMenuCache(dept.code);

    const verifyWb = readWorkbook();
    const verified = verifyWb.MENU_ITEMS.find((i) => i.itemId === itemId);
    if (!verified || verified.updatedAt !== updatedAt) {
      throw new Error('Persistence read-back verification failed after updating item.');
    }
    return {
      item: {
        ...verified,
        variants: verifyWb.VARIANTS.filter((v) => v.itemId === itemId),
        extras: verifyWb.EXTRAS.filter((e) => e.itemId === itemId),
      },
      readBackVerified: true,
    };
  });
}

export async function adminArchiveMenuItem(
  itemId: string,
  actor: StaffUserPublic
): Promise<{ item: MenuItem; readBackVerified: boolean }> {
  return adminUpdateMenuItem(itemId, { publicationState: 'archived' }, actor);
}
