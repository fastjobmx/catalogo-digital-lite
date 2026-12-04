// /tutoriales: the quick start of the free trial (video 00) and the 12 how-to videos for store owners, in the visual system of the home page (V2).
// Plain <video> players (no autoplay, nothing downloaded until play); only one plays at a time.
// Data in src/content/tutorials.ts.
import { useEffect } from 'react'
import { site, whatsappLink } from '../config/site'
import { TUTORIAL_DIR, clock, quickStart, totalMinutes, tutorials, type Tutorial } from '../content/tutorials'
import { NavV2 } from '../v2/NavV2'
import { FooterV2 } from '../v2/FooterV2'
import { Cta } from '../v2/ui'
import { usePointerDepth } from '../v2/depth'

/** Narrower column than the home page: three phone-shaped videos per row. */
const col = 'mx-auto w-full max-w-[64rem] px-5 sm:px-8'

/** ISO 8601 duration: 85.8 → PT1M26S */
const iso = (s: number) => `PT${Math.floor(Math.round(s) / 60)}M${Math.round(s) % 60}S`

/** VideoObject per video (same titles, descriptions and lengths the page shows); video 00 with its computer cut. */
function VideoData() {
  const all = [{ ...quickStart, file: quickStart.desktop.file, poster: quickStart.desktop.poster }, ...tutorials]
  const graph = all.map((t) => ({
    '@type': 'VideoObject',
    name: `${t.n} · ${t.title} | Tutoriales TiendIA Exprés`,
    description: t.summary,
    thumbnailUrl: `${site.url}${t.poster}`,
    uploadDate: '2026-12-04',
    duration: iso(t.seconds),
    contentUrl: `${site.url}${TUTORIAL_DIR}/${t.file}`,
    inLanguage: 'es-CO',
    publisher: { '@type': 'Organization', name: site.wordmark, url: site.url },
  }))
  const json = JSON.stringify({ '@context': 'https://schema.org', '@graph': graph }).replace(/</g, '\\u003c')
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: json }} />
}

function Chip({ children }: { children: string }) {
  return <li className="rounded-full bg-(--v2-surface) px-3.5 py-1.5 text-[0.875rem] text-(--v2-muted) ring-1 ring-inset ring-(--v2-line)">{children}</li>
}

function Card({ t }: { t: Tutorial }) {
  const id = `video-${t.n}`
  return (
    <li className="flex flex-col">
      <video
        controls
        preload="none"
        playsInline
        poster={t.poster}
        width={720}
        height={1280}
        aria-labelledby={id}
        className="aspect-[9/16] h-auto w-full rounded-[1.25rem] bg-(--v2-surface) ring-1 ring-(--v2-line)"
      >
        <source src={`${TUTORIAL_DIR}/${t.file}`} type="video/mp4" />
        <a href={`${TUTORIAL_DIR}/${t.file}`}>Ver el video «{t.title}»</a>
      </video>
      <p className="mt-5 text-[0.8125rem] font-semibold tabular-nums text-(--v2-subtle)">
        Video {t.n} <span aria-hidden="true">·</span> <span className="sr-only">duración </span>{clock(t.seconds)}
      </p>
      <h2 id={id} className="mt-1 text-[1.25rem] font-semibold leading-snug tracking-[-0.015em] text-(--v2-text)">{t.title}</h2>
      <p className="mt-2 text-[0.9375rem] leading-relaxed text-(--v2-muted)">{t.summary}</p>
    </li>
  )
}

/** Video 00: the 16:9 cut from the sm breakpoint up, the 9:16 cut on phones (preload="none": only the one played downloads). */
function QuickStart() {
  const q = quickStart
  return (
    <section aria-labelledby="inicio-rapido" className="pb-20 md:pb-28">
      <div className={`${col} grid items-center gap-x-10 gap-y-8 lg:grid-cols-[minmax(0,1.55fr)_minmax(0,1fr)]`}>
        <div>
          <video controls preload="none" playsInline poster={q.desktop.poster} width={1280} height={720} aria-labelledby="inicio-rapido"
            className="hidden aspect-video h-auto w-full rounded-[1.25rem] bg-(--v2-surface) ring-1 ring-(--v2-line) sm:block">
            <source src={`${TUTORIAL_DIR}/${q.desktop.file}`} type="video/mp4" />
            <a href={`${TUTORIAL_DIR}/${q.desktop.file}`}>Ver el video «{q.title}»</a>
          </video>
          <video controls preload="none" playsInline poster={q.mobile.poster} width={720} height={1280} aria-labelledby="inicio-rapido"
            className="mx-auto aspect-[9/16] h-auto w-full max-w-[22rem] rounded-[1.25rem] bg-(--v2-surface) ring-1 ring-(--v2-line) sm:hidden">
            <source src={`${TUTORIAL_DIR}/${q.mobile.file}`} type="video/mp4" />
            <a href={`${TUTORIAL_DIR}/${q.mobile.file}`}>Ver el video «{q.title}»</a>
          </video>
        </div>
        <div>
          <p className="text-[0.8125rem] font-semibold tabular-nums text-(--v2-subtle)">
            Empieza aquí <span aria-hidden="true">·</span> Video {q.n} <span aria-hidden="true">·</span> <span className="sr-only">duración </span>{clock(q.seconds)}
          </p>
          <h2 id="inicio-rapido" className="mt-1 text-[clamp(1.5rem,2.4vw,2rem)] font-bold leading-[1.12] tracking-[-0.02em] text-(--v2-text)">{q.title}</h2>
          <p className="mt-3 text-[1rem] leading-relaxed text-(--v2-muted)">{q.summary}</p>
          <p className="mt-4 text-[0.9375rem] leading-relaxed text-(--v2-muted)">
            ¿Lo quieres en el otro formato?{' '}
            <a href={`${TUTORIAL_DIR}/${q.desktop.file}`} className="font-semibold text-(--v2-text) underline underline-offset-4">Para computador</a>{' '}
            <span aria-hidden="true">·</span>{' '}
            <a href={`${TUTORIAL_DIR}/${q.mobile.file}`} className="font-semibold text-(--v2-text) underline underline-offset-4">Para celular</a>
          </p>
        </div>
      </div>
    </section>
  )
}

export function TutorialsPage() {
  usePointerDepth()
  // One video at a time: starting one pauses the others.
  useEffect(() => {
    const onPlay = (e: Event) => {
      document.querySelectorAll('video').forEach((v) => { if (v !== e.target && !v.paused) v.pause() })
    }
    document.addEventListener('play', onPlay, true)
    return () => document.removeEventListener('play', onPlay, true)
  }, [])

  return (
    <>
      <NavV2 home={false} current="/tutoriales" />
      <main id="contenido" tabIndex={-1} className="outline-none">
        <section aria-labelledby="tutoriales-titulo" className="pb-16 pt-28 md:pb-20 md:pt-40">
          <div className={`${col}`}>
            <p className="text-[1.0625rem] font-semibold text-(--v2-subtle) md:text-[1.3125rem]">Tutoriales</p>
            <h1 id="tutoriales-titulo" className="v2-display mt-2 max-w-3xl">Aprende a manejar tu tienda en minutos.</h1>
            <p className="v2-lead mt-5 max-w-2xl text-(--v2-muted)">
              {tutorials.length} videos cortos con el panel real, paso a paso. Míralos en orden: cada uno te lleva al siguiente.
            </p>
            <ul className="mt-7 flex flex-wrap gap-2" aria-label="Sobre la serie">
              <Chip>{`${tutorials.length} videos`}</Chip>
              <Chip>{`Unos ${totalMinutes} minutos en total`}</Chip>
              <Chip>Con subtítulos</Chip>
              <Chip>Hechos para ver en el celular</Chip>
            </ul>
          </div>
        </section>

        <QuickStart />

        <section aria-labelledby="serie" className="pb-24 md:pb-32">
          <h2 id="serie" className={`${col} mb-8 text-[clamp(1.5rem,2.4vw,2rem)] font-bold leading-[1.12] tracking-[-0.02em] text-(--v2-text)`}>Los {tutorials.length} videos de la serie</h2>
          <ol className={`${col} grid gap-x-6 gap-y-14 sm:grid-cols-2 lg:grid-cols-3`}>
            {tutorials.map((t) => <Card key={t.n} t={t} />)}
          </ol>
        </section>

        <section aria-labelledby="tutoriales-cta" className="bg-(--v2-bg-alt) py-20 md:py-28">
          <div className={`${col} text-center`}>
            <h2 id="tutoriales-cta" className="text-[clamp(1.85rem,3.3vw,2.75rem)] font-bold leading-[1.08] tracking-[-0.03em]">¿Todavía no tienes tu tienda?</h2>
            <p className="v2-lead mx-auto mt-4 max-w-xl text-(--v2-muted)">Pruébala gratis {site.trial.days} días, sin tarjeta. Si ya la tienes, entra a tu panel y sigue los videos.</p>
            <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
              <Cta href={site.trialUrl} size="lg" external>Probar gratis</Cta>
              <Cta href={site.adminLoginUrl} variant="secondary" size="lg" external>Ingresar a mi tienda</Cta>
            </div>
            <p className="mt-6 text-[0.9375rem] text-(--v2-muted)">
              ¿Te quedó una duda?{' '}
              <a href={whatsappLink('Hola, vi los tutoriales de TiendIA Exprés y tengo una pregunta.')} target="_blank" rel="noopener noreferrer" className="font-semibold text-(--v2-text) underline underline-offset-4">
                Escríbenos por WhatsApp<span className="sr-only"> (se abre en una pestaña nueva)</span>
              </a>
            </p>
          </div>
        </section>
        <VideoData />
      </main>
      <FooterV2 home={false} />
    </>
  )
}
