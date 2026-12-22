import { ImageResponse } from 'next/og';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
const appIcon = readFileSync(join(process.cwd(), 'public', 'cityfavicon.png'));

export const dynamic = 'force-static';
export const generateStaticParams = () => ['180', '192', '512', 'maskable'].map((size) => ({ size }));
export async function GET(_: Request, ctx: { params: Promise<{ size: string }> }) {
  const name = (await ctx.params).size;
  const maskable = name === 'maskable';
  const size = maskable ? 512 : Number(name);
  if (![180, 192, 512].includes(size)) return new Response(null, { status: 404 });
  // Keep the entire wordmark within the circular safe area on adaptive launchers.
  const edge = maskable ? 344 : size;
  return new ImageResponse(
    <div
      style={{
        width: size,
        height: size,
        display: 'flex',
        justifyContent: 'center',
        alignItems: 'center',
        background: '#004aac',
      }}
    >
      <img
        alt=""
        width={edge}
        height={edge}
        src={'data:image/png;base64,' + appIcon.toString('base64')}
      />
    </div>,
    { width: size, height: size },
  );
}
