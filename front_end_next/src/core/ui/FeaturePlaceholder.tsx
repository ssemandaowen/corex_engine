import { SlidersHorizontal } from "lucide-react";

interface Props {
  title: string;
  description: string;
}

export function FeaturePlaceholder({ title, description }: Props) {
  return (
    <section className="page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">COREX CONSOLE</p>
          <h1>{title}</h1>
          <p className="muted">{description}</p>
        </div>
      </div>
      <div className="empty-panel">
        <div className="empty-icon"><SlidersHorizontal size={20} /></div>
        <h2>Foundation is ready</h2>
        <p>This module will be implemented against its verified REST and event contracts. No sample trading data is displayed.</p>
      </div>
    </section>
  );
}
