import { requirePermission } from "@/lib/auth/access";
import { DataTable, type DataColumn } from "@/components/ui/data-table";
import { InviteUserForm } from "@/features/admin/components/invite-user-form";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

const roleLabels: Record<string, string> = {
  cashier: "Cashier",
  pharmacist: "Pharmacist",
  inventory_clerk: "Inventory clerk",
  manager: "Manager",
  owner: "Owner",
};

type Member = {
  id: string;
  full_name: string;
  email: string;
  role: string;
  branch_id: string;
  is_active: boolean;
  invite_pending: boolean;
};

export default async function UsersPage() {
  await requirePermission("user.manage");
  const supabase = await createClient();
  const [{ data: profiles }, { data: roles }, { data: branches }] = await Promise.all([
    supabase.from("profiles").select("id, full_name, branch_id, is_active").order("full_name"),
    supabase.from("user_roles").select("user_id, role, branch_id"),
    supabase.from("branches").select("id, name, code, is_active").order("name"),
  ]);

  let authUsers: { id: string; email?: string; invite_pending: boolean }[] = [];
  let serviceRoleReady = true;
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
    if (error) serviceRoleReady = false;
    else
      authUsers = data.users.map((user) => ({
        id: user.id,
        email: user.email,
        invite_pending: Boolean(user.invited_at && !user.email_confirmed_at),
      }));
  } catch {
    serviceRoleReady = false;
  }

  const branchNames = new Map((branches ?? []).map((branch) => [branch.id, branch.name]));
  const emailByUser = new Map(authUsers.map((user) => [user.id, user.email ?? ""]));
  const invitationByUser = new Map(authUsers.map((user) => [user.id, user.invite_pending]));
  const roleByUser = new Map(
    (roles ?? []).map((assignment) => [assignment.user_id, assignment.role]),
  );
  const members: Member[] = (profiles ?? []).map((profile) => ({
    ...profile,
    email: emailByUser.get(profile.id) ?? "—",
    role: roleByUser.get(profile.id) ?? "unassigned",
    invite_pending: invitationByUser.get(profile.id) ?? false,
  }));
  const activeBranches = (branches ?? []).filter((branch) => branch.is_active);
  const columns: DataColumn<Member>[] = [
    {
      key: "name",
      label: "Name",
      render: (member) => (
        <span className="font-medium text-gray-900 dark:text-white">{member.full_name}</span>
      ),
    },
    { key: "email", label: "Email", render: (member) => member.email },
    { key: "role", label: "Role", render: (member) => roleLabels[member.role] ?? member.role },
    {
      key: "branch",
      label: "Home branch",
      render: (member) => branchNames.get(member.branch_id) ?? "—",
    },
    {
      key: "status",
      label: "Status",
      render: (member) => (
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-medium ${member.invite_pending ? "bg-warning-50 text-warning-700 dark:bg-warning-500/10 dark:text-warning-300" : member.is_active ? "bg-success-50 text-success-700 dark:bg-success-500/10 dark:text-success-300" : "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300"}`}
        >
          {member.invite_pending ? "Invite pending" : member.is_active ? "Active" : "Inactive"}
        </span>
      ),
    },
  ];

  return (
    <>
      <div>
        <p className="text-sm font-medium text-brand-600 dark:text-brand-400">Administration</p>
        <h1 className="mt-2 font-heading text-3xl font-semibold tracking-tight text-gray-900 dark:text-white">
          Team and access
        </h1>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
          Invite staff and assign a role and home branch.
        </p>
      </div>
      {!serviceRoleReady ? (
        <p className="mt-6 rounded-lg bg-warning-50 p-4 text-sm text-warning-800 dark:bg-warning-500/10 dark:text-warning-300">
          Set the server-only `SUPABASE_SERVICE_ROLE_KEY` to send invitations and display Auth email
          addresses.
        </p>
      ) : null}
      {!branches?.length ? (
        <p className="mt-6 rounded-lg bg-warning-50 p-4 text-sm text-warning-800 dark:bg-warning-500/10 dark:text-warning-300">
          Create a branch before inviting staff.
        </p>
      ) : null}
      <section className="mt-7 rounded-xl border border-gray-200 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900 sm:p-6">
        <h2 className="font-heading text-base font-semibold text-gray-900 dark:text-white">
          Invite staff
        </h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          The invitation link lets the recipient set up their password. Public sign-up stays
          disabled.
        </p>
        <div className="mt-5">
          <InviteUserForm branches={activeBranches} />
        </div>
      </section>
      <section className="mt-7 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-200 px-5 py-4 dark:border-gray-800">
          <h2 className="font-heading text-base font-semibold text-gray-900 dark:text-white">
            Staff accounts
          </h2>
        </div>
        <DataTable
          rows={members}
          columns={columns}
          getRowKey={(member) => member.id}
          emptyMessage="No staff profiles are available yet."
        />
      </section>
    </>
  );
}
