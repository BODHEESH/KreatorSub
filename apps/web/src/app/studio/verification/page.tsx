'use client';
import { useQueryClient } from '@tanstack/react-query';
import { ApiForm, str } from '@/components/form';
import { Field, Heading, Loaded, Pick } from '@/components/ui';
import { api } from '@/lib/api';
import { useGet } from '@/lib/hooks';

export default function Verification() {
  const q = useGet<{ verification: string }>('/creators/me');
  const client = useQueryClient();
  return (
    <div className="max-w-xl">
      <Heading title="Verification" />
      <Loaded q={q}>
        {({ verification: v }) =>
          v === 'VERIFIED' ? (
            <p>Your identity is verified. Your name shows a badge and you can request payouts.</p>
          ) : v === 'PENDING' ? (
            <p>We have your details and a person is checking them.</p>
          ) : (
            <>
              {v === 'REJECTED' && (
                <p className="mb-4 text-heart">
                  We could not verify the last details you sent. Check them and try again.
                </p>
              )}
              <p className="mb-6 text-sm text-dim">
                You need this before your first payout. We ask only for the last 4 characters of a document.
                They are encrypted, and each time staff open them is recorded.
              </p>
              <ApiForm
                button="Send for verification"
                submit={async (d) => {
                  await api('/creators/verify', {
                    body: {
                      legalName: str(d, 'legalName'),
                      documentType: str(d, 'documentType'),
                      documentLast4: str(d, 'documentLast4'),
                    },
                  });
                  await client.invalidateQueries({ queryKey: ['/creators/me'] });
                }}
              >
                {(e) => (
                  <>
                    <Field label="Full legal name" name="legalName" autoComplete="off" error={e.legalName} />
                    <Pick
                      label="Document"
                      name="documentType"
                      value="PAN"
                      options={[
                        ['PAN', 'PAN card'],
                        ['PASSPORT', 'Passport'],
                        ['DRIVING_LICENCE', 'Driving licence'],
                      ]}
                    />
                    <Field
                      label="Last 4 characters"
                      name="documentLast4"
                      maxLength={4}
                      autoComplete="off"
                      error={e.documentLast4}
                    />
                  </>
                )}
              </ApiForm>
            </>
          )
        }
      </Loaded>
    </div>
  );
}
