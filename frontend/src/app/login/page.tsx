'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { AuthLayout } from '@/components/auth-layout';
import { Button, FieldError, Input, Label } from '@/components/ui';

const schema = z.object({ email: z.string().email('Enter a valid email'), password: z.string().min(1, 'Password is required') });
type Form = z.infer<typeof schema>;

const DEMO = [
  { email: 'owner@acme.test', role: 'Owner' },
  { email: 'builder@acme.test', role: 'AI Builder' },
  { email: 'operator@acme.test', role: 'Operator' },
  { email: 'auditor@acme.test', role: 'Auditor' },
  { email: 'owner@globex.test', role: 'Other tenant' },
];

export default function LoginPage() {
  const { login, me } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, setValue, formState: { errors, isSubmitting } } = useForm<Form>({ resolver: zodResolver(schema), defaultValues: { email: '', password: '' } });

  useEffect(() => {
    if (me) router.replace('/dashboard');
  }, [me, router]);

  const onSubmit = async (f: Form) => {
    setError(null);
    try {
      await login(f.email, f.password);
      toast.success('Welcome back');
      router.replace('/dashboard');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <AuthLayout>
      <h1 className="text-[22px] font-semibold tracking-tight">Sign in</h1>
      <p className="mt-1 text-[13.5px] text-ink-3">Use a demo account or your own credentials.</p>
      <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
        <div>
          <Label htmlFor="email">Email</Label>
          <Input id="email" type="email" autoComplete="email" placeholder="you@company.com" {...register('email')} />
          <FieldError msg={errors.email?.message} />
        </div>
        <div>
          <Label htmlFor="password">Password</Label>
          <Input id="password" type="password" autoComplete="current-password" {...register('password')} />
          <FieldError msg={errors.password?.message} />
        </div>
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{error}</div>}
        <Button type="submit" className="w-full" loading={isSubmitting}>Sign in</Button>
      </form>
      <div className="mt-6 rounded-xl border border-line bg-white p-3">
        <p className="mb-2 text-[12px] font-medium text-ink-3">Demo accounts · password <code className="font-mono">Password123!</code></p>
        <div className="grid grid-cols-1 gap-1">
          {DEMO.map((d) => (
            <button key={d.email} type="button" onClick={() => { setValue('email', d.email); setValue('password', 'Password123!'); }}
              className="flex items-center justify-between rounded-md px-2 py-1.5 text-left text-[12.5px] hover:bg-zinc-50">
              <span className="font-mono text-ink-2">{d.email}</span>
              <span className="text-ink-3">{d.role}</span>
            </button>
          ))}
        </div>
      </div>
      <p className="mt-6 text-[13px] text-ink-3">New here? <Link href="/register" className="font-medium text-ink underline-offset-2 hover:underline">Create an organization</Link></p>
    </AuthLayout>
  );
}
