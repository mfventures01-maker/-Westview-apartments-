import { ArrowLeft, Search, X } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { MediaFrame } from '../../components/MediaFrame';
import { formatNgnPrice, publicApi } from '../../services/api';
import type {
  MenuDepartment,
  PublicCatalogueResponse,
  PublicMenuItemView,
} from '../../types/hoeos';

interface MenuCataloguePageProps {
  departmentCode: string;
  departments: MenuDepartment[];
  activeApartmentContext: { qrId: string; name: string } | null;
  onNavigate: (path: string) => void;
}

/**
 * Engine 02: Customer-Facing Digital Menu Catalogue
 * - Strictly isolated from Engine 01 routing logic.
 * - Preserves optional apartment context query param so guests never lose their suite page.
 * - Read-only browsing: zero booking, ordering, cart, or checkout controls per scope.
 */
export const MenuCataloguePage: React.FC<MenuCataloguePageProps> = ({
  departmentCode,
  departments,
  activeApartmentContext,
  onNavigate,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [availableOnly, setAvailableOnly] = useState<boolean>(false);
  const [catalogue, setCatalogue] = useState<PublicCatalogueResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [activeItem, setActiveItem] = useState<PublicMenuItemView | null>(null);

  const aptQuery = activeApartmentContext
    ? `?apt=${encodeURIComponent(activeApartmentContext.qrId)}`
    : '';

  // Reset category filter when switching departments
  useEffect(() => {
    setSelectedCategory('all');
  }, [departmentCode]);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    setError(null);

    const timer = window.setTimeout(() => {
      publicApi
        .getCatalogue(departmentCode, {
          category: selectedCategory,
          q: searchQuery,
          availableOnly,
        })
        .then((res) => {
          if (!mounted) return;
          if (res.ok && res.data) {
            setCatalogue(res.data);
          } else {
            setCatalogue(null);
            setError(res.error?.message || 'Unable to load menu catalogue.');
          }
        })
        .catch(() => {
          if (!mounted) return;
          setError('Network error while loading catalogue.');
        })
        .finally(() => {
          if (mounted) setLoading(false);
        });
    }, searchQuery ? 160 : 0);

    return () => {
      mounted = false;
      window.clearTimeout(timer);
    };
  }, [departmentCode, selectedCategory, searchQuery, availableOnly]);

  return (
    <div className="bg-[#FAF8F4]">
      {/* Apartment Context Banner (if guest navigated from a QR destination) */}
      {activeApartmentContext && (
        <div className="border-b border-[rgba(22,48,38,0.1)] bg-[#F3EFE7]">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-xs text-[#5C605D] sm:px-6 lg:px-8">
            <p>
              Viewing menu from{' '}
              <span className="font-medium text-[#163026]">{activeApartmentContext.name}</span>
              <span className="mx-2" aria-hidden="true">
                ·
              </span>
              <span className="font-mono tabular-nums">{activeApartmentContext.qrId}</span>
            </p>
            <button
              type="button"
              onClick={() =>
                onNavigate(`/apartments/${encodeURIComponent(activeApartmentContext.qrId)}`)
              }
              className="inline-flex items-center gap-1 font-medium text-[#163026] hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Return to Apartment
            </button>
          </div>
        </div>
      )}

      <section className="mx-auto max-w-6xl px-4 py-10 sm:px-6 lg:px-8 lg:py-16">
        {/* Heading + Department Switcher */}
        <div className="flex flex-col gap-6 border-b border-[rgba(22,48,38,0.12)] pb-8 md:flex-row md:items-end md:justify-between">
          <div className="space-y-2">
            <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
              Digital Menu Catalogue
            </p>
            <h1 className="font-display text-4xl font-medium tracking-tight text-[#163026] sm:text-5xl">
              {catalogue?.department.name || (departmentCode === 'DRINKS' ? 'Drinks' : 'Food')}
            </h1>
            {catalogue?.department.description && (
              <p className="max-w-xl text-sm text-[#5C605D]">{catalogue.department.description}</p>
            )}
          </div>

          <div
            role="tablist"
            aria-label="Menu departments"
            className="inline-flex self-start border border-[rgba(22,48,38,0.18)] bg-[#F3EFE7] p-1"
          >
            {departments.map((dept) => {
              const active = dept.code.toUpperCase() === departmentCode.toUpperCase();
              return (
                <button
                  key={dept.departmentId}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onNavigate(`/menu/${encodeURIComponent(dept.code)}${aptQuery}`)}
                  className={`min-h-[40px] px-5 py-2 text-xs font-medium tracking-wide transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-[#163026] text-[#FAF8F4]'
                      : 'text-[#5C605D] hover:text-[#163026]'
                  }`}
                >
                  {dept.name}
                </button>
              );
            })}
          </div>
        </div>

        {/* Search & Availability Controls */}
        <div className="mt-6 flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full max-w-md">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5C605D]" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${departmentCode.toLowerCase()} items...`}
              aria-label="Search menu items"
              className="min-h-[44px] w-full border border-[rgba(22,48,38,0.18)] bg-white/70 pl-10 pr-4 text-sm text-[#1D211F] placeholder:text-[#5C605D]/70 focus:border-[#163026] focus:outline-none"
            />
          </div>

          <label className="inline-flex min-h-[40px] items-center gap-2 text-xs font-medium text-[#5C605D] select-none">
            <input
              type="checkbox"
              checked={availableOnly}
              onChange={(e) => setAvailableOnly(e.target.checked)}
              className="h-4 w-4 accent-[#163026]"
            />
            <span>Available items only</span>
          </label>
        </div>

        {/* Category Filter Bar */}
        {catalogue && catalogue.categories.length > 0 && (
          <div
            aria-label="Menu categories"
            className="mt-6 flex gap-2 overflow-x-auto border-b border-[rgba(22,48,38,0.1)] pb-4"
          >
            <button
              type="button"
              onClick={() => setSelectedCategory('all')}
              className={`min-h-[38px] border px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                selectedCategory === 'all'
                  ? 'border-[#163026] bg-[#163026] text-[#FAF8F4]'
                  : 'border-[rgba(22,48,38,0.16)] bg-transparent text-[#5C605D] hover:border-[#163026] hover:text-[#163026]'
              }`}
            >
              All Categories
            </button>
            {catalogue.categories.map((cat) => {
              const active = selectedCategory === cat.slug;
              return (
                <button
                  key={cat.categoryId}
                  type="button"
                  onClick={() => setSelectedCategory(cat.slug)}
                  className={`min-h-[38px] border px-4 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#163026] bg-[#163026] text-[#FAF8F4]'
                      : 'border-[rgba(22,48,38,0.16)] bg-transparent text-[#5C605D] hover:border-[#163026] hover:text-[#163026]'
                  }`}
                >
                  {cat.name}
                </button>
              );
            })}
          </div>
        )}

        {/* Loading / Error / Empty / Grid States */}
        <div className="mt-10">
          {loading ? (
            <div className="py-16 text-center text-sm text-[#5C605D]">
              Loading {departmentCode.toLowerCase()} catalogue...
            </div>
          ) : error ? (
            <div className="border border-[rgba(142,44,40,0.25)] bg-[#F9F1F0] p-8 text-center">
              <p className="font-display text-2xl text-[#8E2C28]">Unable to load menu</p>
              <p className="mt-2 text-sm text-[#5C605D]">{error}</p>
            </div>
          ) : !catalogue || catalogue.items.length === 0 ? (
            <div className="border border-[rgba(22,48,38,0.12)] bg-[#F3EFE7] px-6 py-16 text-center">
              <p className="text-xs font-medium tracking-wider text-[#9A7D43]">
                {selectedCategory === 'all' && !searchQuery.trim()
                  ? 'Awaiting Owner-Approved Inventory'
                  : 'No Matching Items'}
              </p>
              <h2 className="mt-3 font-display text-3xl font-medium text-[#163026]">
                {selectedCategory === 'all' && !searchQuery.trim()
                  ? `${catalogue?.department.name || departmentCode} items have not yet been published`
                  : 'No items match your current filter'}
              </h2>
              <p className="mx-auto mt-3 max-w-md text-sm leading-relaxed text-[#5C605D]">
                {selectedCategory === 'all' && !searchQuery.trim()
                  ? 'Westview never displays placeholder prices or unverified dishes. Authorized staff can add and publish approved items from Staff Administration.'
                  : 'Try selecting another category or clearing your search query.'}
              </p>
              {(selectedCategory !== 'all' || searchQuery.trim() || availableOnly) && (
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory('all');
                    setSearchQuery('');
                    setAvailableOnly(false);
                  }}
                  className="mt-6 inline-flex min-h-[44px] items-center border border-[#163026] px-5 py-2 text-xs font-medium text-[#163026] hover:bg-[#FAF8F4]"
                >
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {catalogue.items.map((item) => (
                <article
                  key={item.itemId}
                  className={`group flex h-full flex-col border-b border-[rgba(22,48,38,0.12)] pb-6 ${
                    item.isAvailable ? '' : 'opacity-75'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setActiveItem(item)}
                    className="block w-full text-left"
                  >
                    <MediaFrame
                      src={item.imageUrl}
                      alt={item.altText || item.name}
                      aspectClass="aspect-[4/3]"
                      fallbackLabel={item.name}
                      fallbackSublabel={item.categoryName}
                      className="transition-transform duration-300 group-hover:-translate-y-0.5"
                    />
                  </button>

                  <div className="mt-4 flex flex-1 flex-col">
                    <p className="text-xs text-[#5C605D]">
                      <span>{item.categoryName}</span>
                      <span className="mx-2" aria-hidden="true">
                        ·
                      </span>
                      <span
                        className={
                          item.isAvailable ? 'text-[#1D5740] font-medium' : 'text-[#8A5D18] font-medium'
                        }
                      >
                        {item.isAvailable ? 'Available' : 'Currently unavailable'}
                      </span>
                    </p>

                    <button
                      type="button"
                      onClick={() => setActiveItem(item)}
                      className="mt-1.5 text-left"
                    >
                      <h2 className="font-display text-2xl font-medium text-[#163026] group-hover:underline underline-offset-4">
                        {item.name}
                      </h2>
                    </button>

                    {item.description && (
                      <p className="mt-2 line-clamp-2 flex-1 text-sm leading-relaxed text-[#5C605D]">
                        {item.description}
                      </p>
                    )}

                    <div className="mt-4 flex items-center justify-between pt-1">
                      <span className="text-sm font-semibold text-[#163026] tabular-nums">
                        {formatNgnPrice(item.price, item.currency)}
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveItem(item)}
                        className="text-xs font-medium text-[#163026] underline-offset-4 hover:underline"
                      >
                        View details
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Item Detail Modal */}
      {activeItem && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="menu-item-detail-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F221B]/60 p-4 backdrop-blur-xs"
          onClick={() => setActiveItem(null)}
        >
          <div
            className="max-h-[90vh] w-full max-w-2xl overflow-y-auto bg-[#FAF8F4] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative">
              <MediaFrame
                src={activeItem.imageUrl}
                alt={activeItem.altText || activeItem.name}
                aspectClass="aspect-[16/10]"
                fallbackLabel={activeItem.name}
                fallbackSublabel={activeItem.categoryName}
                tone="forest"
              />
              <button
                type="button"
                aria-label="Close item details"
                onClick={() => setActiveItem(null)}
                className="absolute right-3 top-3 inline-flex h-10 w-10 items-center justify-center bg-[#FAF8F4]/95 text-[#163026] hover:bg-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="p-6 sm:p-8 space-y-5">
              <div className="space-y-2 border-b border-[rgba(22,48,38,0.12)] pb-5">
                <p className="text-xs text-[#5C605D]">
                  <span>{activeItem.departmentCode}</span>
                  <span className="mx-2" aria-hidden="true">
                    ·
                  </span>
                  <span>{activeItem.categoryName}</span>
                  {activeItem.sku && (
                    <>
                      <span className="mx-2" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-mono tabular-nums">{activeItem.sku}</span>
                    </>
                  )}
                </p>

                <h3
                  id="menu-item-detail-title"
                  className="font-display text-3xl font-medium text-[#163026]"
                >
                  {activeItem.name}
                </h3>

                <div className="flex flex-wrap items-center gap-3 pt-1 text-sm">
                  <span className="font-semibold text-[#163026] tabular-nums">
                    {formatNgnPrice(activeItem.price, activeItem.currency)}
                  </span>
                  <span className="text-[#D9CEB8]" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={
                      activeItem.isAvailable
                        ? 'font-medium text-[#1D5740]'
                        : 'font-medium text-[#8A5D18]'
                    }
                  >
                    {activeItem.isAvailable ? 'Available' : 'Currently unavailable'}
                  </span>
                </div>
              </div>

              <p className="text-sm leading-relaxed text-[#5C605D]">
                {activeItem.description || 'No additional description provided.'}
              </p>

              {activeItem.variants && activeItem.variants.length > 0 && (
                <div className="space-y-2 border-t border-[rgba(22,48,38,0.1)] pt-4">
                  <h4 className="text-xs font-semibold tracking-wider text-[#163026]">
                    Available Variations
                  </h4>
                  <ul className="space-y-1.5 text-sm text-[#5C605D]">
                    {activeItem.variants.map((v) => (
                      <li key={v.variantId} className="flex justify-between">
                        <span>{v.name}</span>
                        <span className="tabular-nums text-[#163026]">
                          {v.priceDelta > 0
                            ? `+${formatNgnPrice(v.priceDelta, activeItem.currency)}`
                            : 'Included'}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {activeItem.extras && activeItem.extras.length > 0 && (
                <div className="space-y-2 border-t border-[rgba(22,48,38,0.1)] pt-4">
                  <h4 className="text-xs font-semibold tracking-wider text-[#163026]">
                    Optional Extras
                  </h4>
                  <ul className="space-y-1.5 text-sm text-[#5C605D]">
                    {activeItem.extras.map((ex) => (
                      <li key={ex.extraId} className="flex justify-between">
                        <span>{ex.name}</span>
                        <span className="tabular-nums text-[#163026]">
                          {formatNgnPrice(ex.price, activeItem.currency)}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="flex justify-end pt-3">
                <button
                  type="button"
                  onClick={() => setActiveItem(null)}
                  className="min-h-[44px] bg-[#163026] px-6 py-2.5 text-sm font-medium text-[#FAF8F4] hover:bg-[#214436]"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
