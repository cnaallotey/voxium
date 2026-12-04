import type { CSSProperties, ReactNode } from "react";
import { FeltBuddy, type CastName } from "./felt";
import { DesktopScreen } from "./desktop-screen";

/** How many slices give the monitor its depth. More slices, smoother edges. */
const SLICES = 14;

/*
 * A desktop computer built in CSS 3D around a live piece of the product: a slim monitor with real depth on a neck and a
 * flat foot, a keyboard and a mouse lying on the desk in front, and one of the felt cast standing beside it. The depth
 * is a stack of rounded slices behind the front bezel, so the edges stay solid. As the page scrolls the whole desk zooms
 * in to full size and back out as it leaves; the screen switches on when the page opens and a glare slides across the
 * glass (desktop.css). Everything but the screen is decoration and hidden from screen readers; the screen keeps its own
 * content and labels.
 */
export function Desktop({ children, buddy = "bit" }: { children: ReactNode; buddy?: CastName }) {
  return (
    <div className="dk">
      <div className="dk-rig">
        <div className="dk-unit">
          <div className="dk-monitor">
            {Array.from({ length: SLICES }, (_, i) => (
              <i key={i} className="dk-slice" style={{ "--z": i + 1 } as CSSProperties} aria-hidden="true" />
            ))}
            <div className="dk-front">
              <i className="dk-cam" aria-hidden="true" />
              <DesktopScreen>
                {children}
                <i className="dk-glare" aria-hidden="true" />
                <i className="dk-off" aria-hidden="true" />
              </DesktopScreen>
            </div>
          </div>
          <div className="dk-stand" aria-hidden="true">
            <div className="dk-neck">
              <i className="dk-neck-f" />
              <i className="dk-neck-l" />
              <i className="dk-neck-r" />
            </div>
            <i className="dk-foot" />
            <i className="dk-foot-edge" />
          </div>
        </div>
        <div className="dk-desk" aria-hidden="true">
          <div className="dk-kb">
            <i className="dk-keys" />
            <i className="dk-space" />
          </div>
          <i className="dk-kb-edge" />
          <i className="dk-mouse" />
          <i className="dk-mouse-edge" />
          <FeltBuddy name="desk" cast={buddy} className="dk-buddy" />
        </div>
      </div>
    </div>
  );
}
