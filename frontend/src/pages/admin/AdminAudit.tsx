import { useCallback } from "react";
import { admin } from "../../api";
import { AdminList } from "../../components/admin/AdminList";
import { AuditList } from "../../components/AuditList";
import { PageHeader } from "../../components/ui/page-header";
import { usePager } from "../../hooks/usePager";
import { useTitle } from "../../hooks/useTitle";

export default function AdminAudit() {
  useTitle("Audit history · Administration");
  const list = usePager(useCallback((cursor, signal) => admin.audit({ cursor }, signal), []));
  return (
    <>
      <PageHeader title="Audit history">What was changed, by whom and when, the latest first. Records can’t be edited or deleted.</PageHeader>
      <AdminList list={list} noun="records">{(items) => <div className="card p-5 sm:p-7"><AuditList entries={items} /></div>}</AdminList>
    </>
  );
}
