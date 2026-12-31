import { launchFaq } from "@/lib/launchFaq";

export function LaunchFaq() {
  return (
    <section aria-labelledby="launch-faq" className="mx-auto w-full max-w-6xl border-t border-line px-4 py-8 text-ink">
      <div className="max-w-3xl">
        <h2 id="launch-faq" className="font-display text-xl font-semibold">Launch FAQ</h2>
        {launchFaq.map((item) => (
          <details key={item.id} className="border-b border-line py-3">
            <summary className="cursor-pointer font-medium">{item.en.question}</summary>
            <p className="mt-2 text-sm leading-relaxed text-mute">{item.en.answer}</p>
          </details>
        ))}
        <div lang="zh-Hans" className="mt-8">
          <h2 className="font-display text-xl font-semibold">发行常见问题</h2>
          {launchFaq.map((item) => (
            <details key={item.id} className="border-b border-line py-3">
              <summary className="cursor-pointer font-medium">{item.zh.question}</summary>
              <p className="mt-2 text-sm leading-relaxed text-mute">{item.zh.answer}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
