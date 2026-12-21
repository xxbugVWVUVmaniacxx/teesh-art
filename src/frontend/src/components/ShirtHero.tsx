import { useEffect, useRef, useState } from 'react';
import type { ShirtScene } from './shirt-hero/scene';
import { withBase } from '../lib/url';

interface Props {
  /** PNG/SVG artwork projected onto the chest. */
  designUrl?: string;
  /** Shirt fabric color (hex). */
  shirtColor?: string;
  /** Static render shown before three.js loads, and instead of 3D when WebGL or motion is unavailable. */
  fallbackSrc?: string;
  alt?: string;
}

function canUse3D(): boolean {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}

/**
 * Floating 3D t-shirt that turns clockwise as the hero scrolls.
 * Scroll range = nearest ancestor with [data-hero-scroll] (falls back to this element).
 * Append ?hero-t=<seconds> to the URL to freeze the idle float for screenshots.
 */
export default function ShirtHero({
  designUrl = withBase('/designs/placeholder-hero.png'),
  shirtColor = '#151515',
  fallbackSrc = withBase('/hero-fallback.webp'),
  alt = 'Black t-shirt with a bold chest print, floating at a three-quarter angle',
}: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [live, setLive] = useState(false);

  useEffect(() => {
    const root = rootRef.current;
    const canvas = canvasRef.current;
    if (!root || !canvas || !canUse3D()) return;

    let scene: ShirtScene | undefined;
    let cancelled = false;
    const range = (root.closest('[data-hero-scroll]') as HTMLElement | null) ?? root;
    const frozen = new URLSearchParams(location.search).get('hero-t');

    const onScroll = () => {
      const rect = range.getBoundingClientRect();
      const span = Math.max(1, rect.height - window.innerHeight);
      scene?.setProgress(-rect.top / span);
    };

    const io = new IntersectionObserver(([entry]) => scene?.setActive(entry.isIntersecting));
    const onVisibility = () => scene?.setActive(!document.hidden);

    import('./shirt-hero/scene')
      .then(({ createShirtScene }) => {
        if (cancelled) return;
        scene = createShirtScene(canvas, {
          designUrl,
          shirtColor,
          frozenTime: frozen !== null ? Number(frozen) || 0 : undefined,
        });
        onScroll();
        window.addEventListener('scroll', onScroll, { passive: true });
        window.addEventListener('resize', onScroll, { passive: true });
        document.addEventListener('visibilitychange', onVisibility);
        io.observe(root);
        return scene.ready.then(() => {
          if (!cancelled) setLive(true);
        });
      })
      .catch((err) => {
        // Keep the static image; 3D is progressive enhancement.
        console.warn('ShirtHero: 3D disabled', err);
      });

    return () => {
      cancelled = true;
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      document.removeEventListener('visibilitychange', onVisibility);
      scene?.dispose();
    };
  }, [designUrl, shirtColor]);

  return (
    <div ref={rootRef} className="shirt-hero" data-live={live || undefined}>
      <img className="shirt-hero__fallback" src={fallbackSrc} alt={alt} fetchPriority="high" decoding="async" />
      <canvas ref={canvasRef} className="shirt-hero__canvas" aria-hidden="true" />
      <style>{`
        .shirt-hero { position: relative; width: 100%; height: 100%; }
        .shirt-hero__fallback, .shirt-hero__canvas {
          position: absolute; inset: 0; width: 100%; height: 100%;
          transition: opacity 0.6s ease;
        }
        .shirt-hero__fallback { object-fit: contain; }
        @media (max-aspect-ratio: 4/5) { .shirt-hero__fallback { object-position: 50% 25%; } }
        .shirt-hero__canvas { opacity: 0; display: block; }
        .shirt-hero[data-live] .shirt-hero__canvas { opacity: 1; }
        .shirt-hero[data-live] .shirt-hero__fallback { opacity: 0; }
      `}</style>
    </div>
  );
}
