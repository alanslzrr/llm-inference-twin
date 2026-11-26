"use client";
import { Button } from "../../components/ui/button";
import { EmptyState } from "../../components/ui/empty-state";
export default function Error({ reset }: { reset: () => void }) {
  return (
    <div role="alert">
      <EmptyState
        title="No se pudo cargar la vista"
        description="El servicio de control no respondió."
        action={<Button onClick={reset}>Reintentar</Button>}
      />
    </div>
  );
}
