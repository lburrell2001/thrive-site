'use client';

// The strip at the top of a client's panel: Lead → Estimate → Project →
// Launched → Monthly, where they are, and the one thing to do next.

import { useState } from 'react';
import Link from 'next/link';
import p from '../proposals/proposals.module.css';
import s from './clientPath.module.css';
import { PATH_STEPS, STEP_LABEL, type ClientPath as Path } from '@/lib/clientPath';
import { MonthlyDialog } from '../clients/MonthlyDialog';
import { PlanActions } from '../clients/PlanActions';

export function ClientPath({ path, contactId, onChange, notify }: { path: Path; contactId: string; onChange: () => void | Promise<void>; notify: (message: string, tone?: 'ok' | 'error') => void }) {
  const [moving, setMoving] = useState(false);
  const at = PATH_STEPS.indexOf(path.step);
  const done = (message: string, tone?: 'ok' | 'error') => { setMoving(false); notify(message, tone); void onChange(); };
  return (
    <div className={s.path}>
      <ol className={s.steps}>
        {PATH_STEPS.map((x, i) => {
          const on = i === at;
          const past = i < at || (x === 'monthly' && path.monthly);
          return <li key={x} className={`${s.step} ${on ? s.on : past ? s.past : ''}`} aria-current={on ? 'step' : undefined}>{STEP_LABEL[x]}</li>;
        })}
      </ol>
      <div className={s.next}>
        <span>{path.line}{path.plan?.state === 'offered' && path.plan.viewed_at ? '. They’ve opened it' : ''}</span>
        <span className={s.actions}>
          {path.plan && <PlanActions plan={path.plan} onDone={done} canEnd={path.step === 'monthly'} />}
          {path.next?.kind === 'link' && <Link href={path.next.href} className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`}>{path.next.label}</Link>}
          {path.next?.kind === 'monthly' && <button type="button" className={`${p.btn} ${p.btnSmall} ${p.btnPrimary}`} onClick={() => setMoving(true)}>{path.next.label}</button>}
        </span>
      </div>
      {moving && path.next?.kind === 'monthly' && <MonthlyDialog contactId={contactId} projectId={path.next.project_id} onClose={() => setMoving(false)} onDone={done} />}
    </div>
  );
}
