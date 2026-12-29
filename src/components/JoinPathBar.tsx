import { PATH_STEPS } from '@/lib/joiningRules';

/** The four steps, with where this person is. Staff see it on Joining, and the
 * applicant on their own page (app/clans/join). */
export default function JoinPathBar({ step, names = PATH_STEPS }: { step: number; names?: readonly string[] }) {
  return (
    <ol className="mb-5 grid grid-cols-4 gap-1.5" aria-label="How far along">
      {names.map((n, i) => {
        const done = i < step || step === names.length - 1;
        return (
          <li key={n} aria-current={i === step ? 'step' : undefined}>
            <span className={`block h-1 rounded-sm ${done ? 'bg-[#86e0b4]' : i === step ? 'bg-gold' : 'bg-card-border'}`} />
            <span className={`mt-1.5 block text-[12.5px] leading-snug ${i === step ? `font-semibold ${done ? 'text-[#86e0b4]' : 'text-gold'}` : done ? 'text-foreground/80' : 'text-text-dim'}`}>{n}</span>
          </li>
        );
      })}
    </ol>
  );
}
