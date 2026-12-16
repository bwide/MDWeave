import type { RefObject } from 'react';
import { Info } from 'lucide-react';

interface HtmlViewProps {
  srcdoc: string;
  title: string;
  frameRef: RefObject<HTMLIFrameElement | null>;
  missingAssets: number;
}

export default function HtmlView({ srcdoc, title, frameRef, missingAssets }: HtmlViewProps) {
  return (
    <div className="html-view">
      {missingAssets > 0 ? (
        <div className="html-notice">
          <Info size={15} />
          {missingAssets === 1 ? '1 asset could not be loaded.' : `${missingAssets} assets could not be loaded.`} Scripts are
          disabled; styles and images load through your GitHub token.
        </div>
      ) : null}
      <iframe
        ref={frameRef}
        className="html-frame"
        title={`HTML document: ${title}`}
        sandbox="allow-same-origin allow-top-navigation-by-user-activation"
        srcDoc={srcdoc}
      />
    </div>
  );
}
