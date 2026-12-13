"use client";

import { useCallback, useEffect, useState } from "react";
import { Users, UserPlus, LogOut, Trash2, Info } from "lucide-react";
import { useAppDispatch, useAppSelector } from "@/store/hooks";
import { selectIsHouseholdOnly, selectMemberships } from "@/store/selectors";
import { inviteHousehold, removeHousehold } from "@/store/thunks";
import { api } from "@/lib/api";
import {
  PageHeader,
  Card,
  SectionCard,
  Badge,
  EmptyState,
  ConfirmDialog,
} from "@/components/ui";
import { Field, Input, Select } from "@/components/ui/form";
import { fromNow } from "@/lib/format";
import type { HouseholdRelation, PropertyMember } from "@/types";

export const MAX_HOUSEHOLD = 5;

const RELATIONS: { value: HouseholdRelation; label: string }[] = [
  { value: "spouse", label: "Spouse" },
  { value: "partner", label: "Partner" },
  { value: "child", label: "Child" },
  { value: "parent", label: "Parent" },
  { value: "sibling", label: "Sibling" },
  { value: "relative", label: "Other relative" },
  { value: "other", label: "Someone else" },
];

const relationLabel = (r?: string | null) =>
  RELATIONS.find((x) => x.value === r)?.label ?? "Household";

/**
 * A tenant's household: the family they have invited to share the home. A family member sees what the tenant sees, pays, tops up
 * meters and raises maintenance, but cannot set up auto-debit or invite others. The tenant can remove anyone at any time.
 */
export function PortalHousehold() {
  const dispatch = useAppDispatch();
  const householdOnly = useAppSelector(selectIsHouseholdOnly);
  const memberships = useAppSelector(selectMemberships);
  const [people, setPeople] = useState<PropertyMember[] | null>(null);
  const [email, setEmail] = useState("");
  const [relation, setRelation] = useState<HouseholdRelation>("spouse");
  const [sending, setSending] = useState(false);
  const [removing, setRemoving] = useState<PropertyMember | null>(null);

  const load = useCallback(async () => {
    try {
      setPeople(await api.household());
    } catch {
      setPeople([]);
    }
  }, []);

  useEffect(() => {
    if (!householdOnly) void load();
  }, [householdOnly, load]);

  if (householdOnly) {
    const mine = memberships.filter(
      (m) => m.household && m.status === "active",
    );
    return (
      <div>
        <PageHeader
          title="My Household"
          subtitle="You share this home as a family member"
        />
        {mine.map((m) => (
          <div key={m.id} data-testid="household-membership">
            <Card className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-100 text-brand-700">
                <Users className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-semibold text-ink-800">
                  {m.propertyName ?? "Your home"}
                </p>
                <p className="text-xs text-ink-500">
                  You can see bills and meters, pay, and raise maintenance. The
                  tenant manages auto-debit and who else is here.
                </p>
              </div>
              <button
                className="btn-secondary text-red-600"
                onClick={() => setRemoving(m)}
              >
                <LogOut className="h-4 w-4" /> Leave
              </button>
            </Card>
          </div>
        ))}
        <ConfirmDialog
          open={removing !== null}
          title="Leave this household?"
          message="You will stop seeing this home's bills, meters and notices. The tenant can invite you again."
          confirmLabel="Leave"
          danger
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            if (removing) await dispatch(removeHousehold(removing.id, true));
            setRemoving(null);
          }}
        />
      </div>
    );
  }

  const count = people?.length ?? 0;
  const full = count >= MAX_HOUSEHOLD;

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || full) return;
    setSending(true);
    const ok = await dispatch(inviteHousehold(email, relation));
    setSending(false);
    if (ok) {
      setEmail("");
      await load();
    }
  };

  return (
    <div>
      <PageHeader
        title="My Household"
        subtitle="Invite family to share your home on the portal"
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          <SectionCard
            title={`People in your household (${count} of ${MAX_HOUSEHOLD})`}
          >
            {people === null ? (
              <p className="py-6 text-center text-sm text-ink-400">Loading…</p>
            ) : people.length === 0 ? (
              <EmptyState
                icon={<Users className="h-6 w-6" />}
                title="Just you so far"
                description="Invite a family member and they can see your bills and meters, pay, and raise maintenance requests."
              />
            ) : (
              <ul className="divide-y divide-ink-100">
                {people.map((p) => (
                  <li
                    key={p.id}
                    className="flex items-center gap-3 py-3"
                    data-testid="household-person"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink-800">
                        {p.email}
                      </p>
                      <p className="text-xs text-ink-500">
                        {relationLabel(p.relation)}
                        {p.invitedAt
                          ? ` · invited ${fromNow(p.invitedAt)}`
                          : ""}
                      </p>
                    </div>
                    <Badge tone={p.status === "active" ? "green" : "amber"}>
                      {p.status === "active" ? "Joined" : "Invited"}
                    </Badge>
                    <button
                      className="btn-secondary text-red-600"
                      aria-label={`Remove ${p.email}`}
                      onClick={() => setRemoving(p)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </SectionCard>
        </div>

        <div className="space-y-4">
          <Card>
            <form onSubmit={send} className="space-y-3">
              <p className="flex items-center gap-2 text-sm font-semibold text-ink-800">
                <UserPlus className="h-4 w-4" /> Invite someone
              </p>
              <Field label="Email address">
                <Input
                  aria-label="Email address"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  disabled={full}
                />
              </Field>
              <Field label="They are your">
                <Select
                  aria-label="Relationship"
                  value={relation}
                  onChange={(e) =>
                    setRelation(e.target.value as HouseholdRelation)
                  }
                  disabled={full}
                >
                  {RELATIONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </Field>
              <button
                className="btn-primary w-full"
                disabled={sending || full || !email.trim()}
              >
                {sending ? "Sending…" : "Send invitation"}
              </button>
              {full && (
                <p className="text-xs text-amber-600">
                  You have {MAX_HOUSEHOLD} people. Remove someone to invite
                  another.
                </p>
              )}
            </form>
          </Card>
          <Card>
            <p className="flex items-center gap-2 text-sm font-semibold text-ink-800">
              <Info className="h-4 w-4" /> What they can do
            </p>
            <p className="mt-2 text-sm text-ink-500">
              See your lease, bills, meters and notices; pay and top up meters;
              raise and follow maintenance. They cannot set up auto-debit, save
              a card, or invite anyone. Your property manager is told when
              someone joins.
            </p>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={removing !== null}
        title="Remove from your household?"
        message={
          removing
            ? `${removing.email} will no longer see your bills, meters or notices.`
            : ""
        }
        confirmLabel="Remove"
        danger
        onClose={() => setRemoving(null)}
        onConfirm={async () => {
          if (removing) {
            await dispatch(removeHousehold(removing.id));
            await load();
          }
          setRemoving(null);
        }}
      />
    </div>
  );
}
