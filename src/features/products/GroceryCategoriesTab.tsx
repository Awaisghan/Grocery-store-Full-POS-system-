import { useCallback, useEffect, useState } from 'react';
import { Plus } from 'lucide-react';
import { Badge } from '../../components/ui/Badge';
import { Card } from '../../components/ui/Card';
import type { ProductCategoryItem } from '../../types/ipc';

export function GroceryCategoriesTab() {
  const [categories, setCategories] = useState<ProductCategoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!window.poshak?.catalog) return;
    setLoading(true);
    const res = await window.poshak.catalog.listCategories({ includeInactive: true });
    setLoading(false);
    if (res.ok) {
      setCategories(res.data);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    window.poshak?.catalog.listCategories({ includeInactive: true }).then((res) => {
      if (cancelled) return;
      setLoading(false);
      if (res.ok) {
        setCategories(res.data);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!window.poshak?.catalog) return;
    setSaving(true);
    setError(null);
    try {
      const res = await window.poshak.catalog.createCategory({
        name: name.trim(),
        code: code.trim().toUpperCase(),
        sortOrder: categories.length + 1,
      });
      if (!res.ok) {
        setError(res.error.message);
        return;
      }
      setName('');
      setCode('');
      await load();
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (cat: ProductCategoryItem) => {
    if (!window.poshak?.catalog) return;
    await window.poshak.catalog.updateCategory({
      id: cat.id,
      isActive: !cat.isActive,
    });
    await load();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <Card>
        <h2 className="card-title">Grocery Categories</h2>
        <p className="card-subtitle">
          Organize products into store aisles &amp; groups (e.g. Biscuits &amp; Snacks, Atta &amp; Grains, Oil &amp; Ghee).
        </p>

        {error && <div className="alert alert-error">{error}</div>}

        <form
          onSubmit={(e) => void handleCreate(e)}
          style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 16 }}
        >
          <div style={{ flex: '2 1 220px' }}>
            <label className="field-label">Category Name</label>
            <input
              type="text"
              className="input"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Cold Drinks & Juices"
            />
          </div>
          <div style={{ flex: '1 1 120px', maxWidth: 160 }}>
            <label className="field-label">Short Code</label>
            <input
              type="text"
              className="input mono"
              required
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="e.g. DRK"
              maxLength={12}
            />
          </div>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            <Plus size={14} />
            {saving ? 'Adding...' : 'Add Category'}
          </button>
        </form>

        {loading ? (
          <div style={{ padding: 20, color: 'var(--text-muted)' }}>Loading categories...</div>
        ) : (
          <table className="kv-table">
            <thead>
              <tr>
                <th>Category</th>
                <th>Code</th>
                <th>Status</th>
                <th style={{ textAlign: 'right' }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {categories.map((cat) => (
                <tr key={cat.id}>
                  <td style={{ fontWeight: 600 }}>{cat.name}</td>
                  <td>
                    <span className="mono">{cat.code}</span>
                  </td>
                  <td>
                    <Badge variant={cat.isActive ? 'success' : 'neutral'}>
                      {cat.isActive ? 'Active' : 'Inactive'}
                    </Badge>
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: '4px 10px', fontSize: 12 }}
                      onClick={() => void handleToggle(cat)}
                    >
                      {cat.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Card>
    </div>
  );
}
