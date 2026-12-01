'use client';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { fmtCompact } from '@/lib/utils';

// Reference palette (dataviz skill): series blue + reserved status colors.
export const C = { series: '#257de0', good: '#0aac23', critical: '#dc3c3d', neutral: '#a1a1aa', grid: '#efefef', text: '#8a8a93' };

const axis = { tick: { fill: C.text, fontSize: 11 }, axisLine: false, tickLine: false } as const;

function TipBox({ active, payload, label, fmt }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-line bg-white px-3 py-2 text-[12px] shadow-lg">
      <p className="mb-1 font-medium text-ink">{label}</p>
      {payload.map((p: any) => (
        <div key={p.dataKey} className="flex items-center gap-2 text-ink-2">
          <span className="h-2 w-2 rounded-sm" style={{ background: p.color ?? p.fill }} />
          <span className="flex-1">{p.name}</span>
          <span className="tabular font-medium text-ink">{fmt ? fmt(p.value) : p.value}</span>
        </div>
      ))}
    </div>
  );
}

export function TrendArea({ data, x, y, name, fmt, height = 220 }: { data: any[]; x: string; y: string; name: string; fmt?: (v: number) => string; height?: number }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
        <defs>
          <linearGradient id={`g-${y}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={C.series} stopOpacity={0.18} />
            <stop offset="100%" stopColor={C.series} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid vertical={false} stroke={C.grid} />
        <XAxis dataKey={x} {...axis} minTickGap={24} />
        <YAxis {...axis} width={48} tickFormatter={(v) => (fmt ? fmt(v) : fmtCompact(v))} />
        <Tooltip content={<TipBox fmt={fmt} />} cursor={{ stroke: '#d4d4d8', strokeWidth: 1 }} />
        <Area type="monotone" dataKey={y} name={name} stroke={C.series} strokeWidth={2} fill={`url(#g-${y})`} activeDot={{ r: 4, stroke: '#fff', strokeWidth: 2 }} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function StatusBars({ data, x, height = 220 }: { data: any[]; x: string; height?: number }) {
  return (
    <div>
      <ResponsiveContainer width="100%" height={height}>
        <BarChart data={data} margin={{ top: 8, right: 8, left: -16, bottom: 0 }} barCategoryGap="28%">
          <CartesianGrid vertical={false} stroke={C.grid} />
          <XAxis dataKey={x} {...axis} minTickGap={16} />
          <YAxis {...axis} allowDecimals={false} width={40} />
          <Tooltip content={<TipBox />} cursor={{ fill: '#f4f4f5' }} />
          <Bar dataKey="completed" name="Completed" stackId="s" fill={C.good} stroke="#fff" strokeWidth={1} />
          <Bar dataKey="failed" name="Failed" stackId="s" fill={C.critical} stroke="#fff" strokeWidth={1} />
          <Bar dataKey="other" name="Other" stackId="s" fill={C.neutral} stroke="#fff" strokeWidth={1} radius={[4, 4, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
      <Legend items={[{ c: C.good, l: 'Completed' }, { c: C.critical, l: 'Failed' }, { c: C.neutral, l: 'Other (cancelled / waiting)' }]} />
    </div>
  );
}

export function HBars({ data, label, value, fmt }: { data: any[]; label: string; value: string; fmt?: (v: number) => string }) {
  const max = Math.max(1, ...data.map((d) => Number(d[value])));
  return (
    <div className="space-y-2.5">
      {data.map((d) => (
        <div key={d[label]} className="group" title={`${d[label]}: ${fmt ? fmt(d[value]) : d[value]}`}>
          <div className="mb-1 flex justify-between text-[12.5px]">
            <span className="truncate text-ink-2">{d[label]}</span>
            <span className="tabular font-medium text-ink">{fmt ? fmt(d[value]) : fmtCompact(d[value])}</span>
          </div>
          <div className="h-2 rounded-full bg-zinc-100">
            <div className="h-2 rounded-full transition-all group-hover:opacity-80" style={{ width: `${(Number(d[value]) / max) * 100}%`, background: C.series }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { c: string; l: string }[] }) {
  return (
    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 px-1 text-[12px] text-ink-2">
      {items.map((i) => (
        <span key={i.l} className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: i.c }} />{i.l}</span>
      ))}
    </div>
  );
}
