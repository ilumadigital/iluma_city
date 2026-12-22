import { ImageResponse } from 'next/og';
export const dynamic = 'force-static';
export const generateStaticParams = () => ['180', '192', '512'].map((size) => ({ size }));
export async function GET(_: Request, ctx: { params: Promise<{ size: string }> }) {
  const size = Number((await ctx.params).size);
  if (![180, 192, 512].includes(size)) return new Response(null, { status: 404 });
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'linear-gradient(150deg,#4265e8,#132e99)',
        color: 'white',
        fontWeight: 700,
      }}
    >
      <span style={{ fontSize: size * 0.095, letterSpacing: size * 0.038 }}>ILUMA</span>
      <span style={{ fontSize: size * 0.26, letterSpacing: -size * 0.018, lineHeight: 1 }}>CITY</span>
    </div>,
    { width: size, height: size },
  );
}
