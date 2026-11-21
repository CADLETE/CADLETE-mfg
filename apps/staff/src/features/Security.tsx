import { MfaSettings } from '@cadlete/ui/security';
import StaffFrame, { PageTitle, Panel } from './frame';

export default function Security() {
  return (
    <StaffFrame active="Security">
      {() => (
        <>
          <PageTitle
            title="Two-step sign-in"
            sub="A code from your phone at every sign-in, so a stolen password alone cannot open your account."
          />
          <div className="max-w-2xl">
            <Panel>
              <MfaSettings />
            </Panel>
          </div>
        </>
      )}
    </StaffFrame>
  );
}
