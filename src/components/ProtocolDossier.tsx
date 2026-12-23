import { useMemo, useState } from 'react';
import { ExternalLink, Search } from 'lucide-react';
import { DEVICE_SPEC, VERIFIED_EVIDENCE } from '../data/verifiedData';
import { EvidenceStatus } from '../types';

const STATUS_FILTERS: { id: 'all' | EvidenceStatus; label: string }[] = [
  { id: 'all', label: 'All findings' },
  { id: 'verified', label: 'Verified' },
  { id: 'partial', label: 'Partial / Related' },
  { id: 'unverified', label: 'Unverified' },
];

const STATUS_TEXT: Record<EvidenceStatus, { label: string; className: string }> = {
  verified: { label: 'Verified', className: 'text-emerald-700' },
  partial: { label: 'Partial / Related', className: 'text-amber-700' },
  unverified: { label: 'Unverified', className: 'text-slate-500' },
};

export function ProtocolDossier() {
  const [filter, setFilter] = useState<'all' | EvidenceStatus>('all');
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return VERIFIED_EVIDENCE.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (!q) return true;
      return (
        item.topic.toLowerCase().includes(q) ||
        item.finding.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.implication.toLowerCase().includes(q)
      );
    });
  }, [filter, query]);

  const counts = useMemo(
    () => ({
      verified: VERIFIED_EVIDENCE.filter((e) => e.status === 'verified').length,
      partial: VERIFIED_EVIDENCE.filter((e) => e.status === 'partial').length,
      unverified: VERIFIED_EVIDENCE.filter((e) => e.status === 'unverified').length,
    }),
    []
  );

  return (
    <div className="space-y-8">
      {/* Device Spec Summary */}
      <section className="bg-white border border-slate-200 rounded-md p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-4 pb-5 border-b border-slate-200">
          <div>
            <h2 className="text-xl font-semibold text-slate-900 font-display tracking-tight">
              Verified Device &amp; Protocol Dossier
            </h2>
            <p className="text-sm text-slate-600 mt-1 max-w-2xl">
              Strict separation of what is proven on your watch, what is documented in public RTL8762C / wearable sources, and what remains unverified.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-600 tabular-nums">
            {counts.verified} verified · {counts.partial} partial · {counts.unverified} unverified
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-6 gap-y-4 pt-5 text-xs">
          <div>
            <div className="text-slate-500">Device &amp; firmware</div>
            <div className="font-mono font-medium text-slate-900 mt-0.5">
              {DEVICE_SPEC.model} · {DEVICE_SPEC.firmware}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Reported SoC &amp; radio</div>
            <div className="font-mono font-medium text-slate-900 mt-0.5">
              {DEVICE_SPEC.chipset} · {DEVICE_SPEC.bluetoothVersion}
            </div>
          </div>
          <div>
            <div className="text-slate-500">BLE identity</div>
            <div className="font-mono font-medium text-slate-900 mt-0.5">
              {DEVICE_SPEC.bluetoothName} · {DEVICE_SPEC.macAddress}
            </div>
          </div>
          <div>
            <div className="text-slate-500">Companion app &amp; lab</div>
            <div className="font-mono font-medium text-slate-900 mt-0.5">
              {DEVICE_SPEC.companionApp} · {DEVICE_SPEC.hostPhone}
            </div>
          </div>
        </div>
      </section>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-1 bg-slate-200/70 p-1 rounded">
          {STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded whitespace-nowrap shrink-0 transition-colors ${
                filter === f.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter findings..."
            aria-label="Filter protocol findings"
            className="w-full pl-9 pr-3 py-2 text-xs bg-white border border-slate-300 rounded focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
        </div>
      </div>

      {/* Evidence Ledger */}
      <div className="bg-white border border-slate-200 rounded-md divide-y divide-slate-200">
        {filtered.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No findings match the current filter.
          </div>
        ) : (
          filtered.map((item) => {
            const st = STATUS_TEXT[item.status];
            return (
              <article key={item.id} className="p-6 space-y-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h3 className="text-base font-semibold text-slate-900 font-display tracking-tight">
                    {item.topic}
                  </h3>
                  <div className="text-xs flex items-center gap-2">
                    <span className="text-slate-500">{item.category}</span>
                    <span aria-hidden="true" className="text-slate-300">·</span>
                    <span className={`font-medium ${st.className}`}>{st.label}</span>
                  </div>
                </div>

                <p className="text-sm text-slate-800 leading-relaxed max-w-4xl">
                  {item.finding}
                </p>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs">
                  <div>
                    <span className="font-medium text-slate-700">Evidence basis: </span>
                    <span className="text-slate-600">{item.evidence}</span>
                  </div>
                  <div>
                    <span className="font-medium text-slate-700">Project implication: </span>
                    <span className="text-slate-600">{item.implication}</span>
                  </div>
                </div>

                <div className="pt-1 text-xs text-slate-500">
                  Source: {item.sourceUrl ? (
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#1D4ED8] hover:underline inline-flex items-center gap-1"
                    >
                      {item.sourceLabel}
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  ) : (
                    <span>{item.sourceLabel}</span>
                  )}
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
