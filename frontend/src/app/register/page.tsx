'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { toast } from 'sonner';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { AuthLayout } from '@/components/auth-layout';
import { Button, FieldError, Input, Label } from '@/components/ui';

const schema = z.object({
  orgName: z.string().trim().min(2, 'At least 2 characters'),
  name: z.string().trim().min(2, 'At least 2 characters'),
  email: z.string().email('Enter a valid email'),
  password: z.string().min(8, 'At least 8 characters'),
});
type Form = z.infer<typeof schema>;

export default function RegisterPage() {
  const { register: signup } = useAuth();
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const { register, handleSubmit, formState: { errors, isSubmitting } } = useForm<Form>({ resolver: zodResolver(schema) });

  const onSubmit = async (f: Form) => {
    setError(null);
    try {
      await signup(f);
      toast.success('Organization created — you are the owner');
      router.replace('/dashboard');
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <AuthLayout>
      <h1 className="text-[22px] font-semibold tracking-tight">Create your organization</h1>
      <p className="mt-1 text-[13.5px] text-ink-3">You&apos;ll start on the Free plan with the default tool registry.</p>
      <form onSubmit={handleSubmit(onSubmit)} className="mt-6 space-y-4" noValidate>
        <div><Label htmlFor="orgName">Organization name</Label><Input id="orgName" placeholder="Acme Inc." {...register('orgName')} /><FieldError msg={errors.orgName?.message} /></div>
        <div><Label htmlFor="name">Your name</Label><Input id="name" {...register('name')} /><FieldError msg={errors.name?.message} /></div>
        <div><Label htmlFor="email">Work email</Label><Input id="email" type="email" {...register('email')} /><FieldError msg={errors.email?.message} /></div>
        <div><Label htmlFor="password" hint="min. 8 characters">Password</Label><Input id="password" type="password" {...register('password')} /><FieldError msg={errors.password?.message} /></div>
        {error && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-[13px] text-red-700">{error}</div>}
        <Button type="submit" className="w-full" loading={isSubmitting}>Create organization</Button>
      </form>
      <p className="mt-6 text-[13px] text-ink-3">Already have an account? <Link href="/login" className="font-medium text-ink hover:underline">Sign in</Link></p>
    </AuthLayout>
  );
}
