import { Bot, ShieldCheck, Sparkles, Workflow } from 'lucide-react';

export function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.05fr]">
      <div className="flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-ink text-white"><Sparkles className="h-4 w-4" /></div>
            <span className="text-[16px] font-semibold tracking-tight">AgentSphere</span>
          </div>
          {children}
        </div>
      </div>
      <div className="relative hidden overflow-hidden border-l border-line bg-[#0f0f12] lg:block">
        <div className="absolute inset-0 opacity-[0.35] [background-image:radial-gradient(#3f3f46_1px,transparent_1px)] [background-size:22px_22px]" />
        <div className="relative flex h-full flex-col justify-center px-14 text-zinc-100">
          <p className="mb-3 text-[12px] font-medium uppercase tracking-[0.18em] text-zinc-500">Multi-tenant AI platform</p>
          <h2 className="max-w-md text-[30px] font-semibold leading-tight tracking-tight">Build agents your team can trust in production.</h2>
          <p className="mt-3 max-w-md text-[14px] leading-relaxed text-zinc-400">Versioned prompts, allowlisted tools, grounded knowledge, human approvals and full execution traces — with quotas so nothing runs away.</p>
          <div className="mt-10 space-y-3">
            {[
              { icon: Bot, t: 'Agent builder', d: 'Prompts, models, tools and knowledge per agent' },
              { icon: Workflow, t: 'Workflows', d: 'Agent, tool, condition and approval steps' },
              { icon: ShieldCheck, t: 'Guardrails', d: 'Tenant isolation, approvals, step & spend limits' },
            ].map(({ icon: Icon, t, d }) => (
              <div key={t} className="flex max-w-md items-start gap-3 rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5">
                <Icon className="mt-0.5 h-4 w-4 text-indigo-300" />
                <div>
                  <p className="text-[13.5px] font-medium">{t}</p>
                  <p className="text-[12.5px] text-zinc-400">{d}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
