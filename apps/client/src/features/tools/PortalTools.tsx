import { PageHeader } from '@cadlete/ui';
import ClientFrame from '../frame';
import CadViewer from './CadViewer';
import GerberViewer from './GerberViewer';

/** The free viewers inside the signed-in portal. */
export function PortalCadViewer() {
  return (
    <ClientFrame active="CAD viewer">
      {() => (
        <div className="space-y-6">
          <PageHeader
            label="Free tools"
            title="CAD viewer"
            sub="Open STEP, IGES, STL, OBJ and 3MF files in your browser. Nothing is uploaded until you ask for a quote."
          />
          <CadViewer portal />
        </div>
      )}
    </ClientFrame>
  );
}

export function PortalGerberViewer() {
  return (
    <ClientFrame active="Gerber viewer">
      {() => (
        <div className="space-y-6">
          <PageHeader
            label="Free tools"
            title="Gerber viewer"
            sub="See your board top and bottom, its size and layers, from a Gerber ZIP. Nothing is uploaded until you ask for a quote."
          />
          <GerberViewer portal />
        </div>
      )}
    </ClientFrame>
  );
}
