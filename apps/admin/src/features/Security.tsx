import { MfaSettings } from '@cadlete/ui/security';
import AdminFrame, { PageTitle, Panel } from './frame';

export default function Security() {
  return (
    <AdminFrame active="Security">
      {() => (
        <>
          <PageTitle title="Two-step sign-in" sub="The same setting as in the staff console: one phone app covers both." />
          <div className="max-w-2xl">
            <Panel>
              <MfaSettings />
            </Panel>
          </div>
        </>
      )}
    </AdminFrame>
  );
}
