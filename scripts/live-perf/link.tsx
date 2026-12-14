// next/link and next/image for the bundled page (no Next router there): plain elements.
import { forwardRef, type AnchorHTMLAttributes, type ImgHTMLAttributes } from "react";

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { href: string | { pathname?: string }; prefetch?: unknown; scroll?: unknown; replace?: unknown };
const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link(props, ref) {
  const rest: Record<string, unknown> = { ...props };
  for (const k of ["href", "prefetch", "scroll", "replace"]) delete rest[k];
  const href = typeof props.href === "string" ? props.href : (props.href.pathname ?? "#");
  return <a ref={ref} href={href} {...(rest as AnchorHTMLAttributes<HTMLAnchorElement>)} />;
});
export default Link;
export const useLinkStatus = () => ({ pending: false });

export function Image(props: ImgHTMLAttributes<HTMLImageElement> & { fill?: unknown; priority?: unknown; unoptimized?: unknown }) {
  const rest: Record<string, unknown> = { ...props };
  for (const k of ["fill", "priority", "unoptimized"]) delete rest[k];
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
  return <img {...(rest as ImgHTMLAttributes<HTMLImageElement>)} />;
}
