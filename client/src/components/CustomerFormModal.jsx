// client/src/components/CustomerFormModal.jsx
import React, { useState, useEffect } from 'react';
import { api } from '../services/api';
import { Building2, X, AlertCircle } from 'lucide-react';

const EMPTY_CUSTOMER = {
  company_name: '',
  contact_person: '',
  email: '',
  phone: '',
  gst_number: '',
  address: '',
  country_id: '',
  state_id: '',
  city_id: '',
  pincode: '',
  status: 'active'
};

export default function CustomerFormModal({
  open,
  customer = null,
  countries: initialCountries = null,
  onClose,
  onSaved
}) {
  const isEdit = Boolean(customer?.id);
  const [formState, setFormState] = useState(EMPTY_CUSTOMER);
  const [countries, setCountries] = useState(initialCountries || []);
  const [states, setStates] = useState([]);
  const [cities, setCities] = useState([]);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    if (!open) return;
    setErrorMsg('');

    const init = async () => {
      try {
        if (!initialCountries || initialCountries.length === 0) {
          const cRes = await api.getCountries();
          setCountries(cRes.data || []);
        } else {
          setCountries(initialCountries);
        }

        if (customer?.id) {
          setFormState({
            company_name: customer.company_name || '',
            contact_person: customer.contact_person || '',
            email: customer.email || '',
            phone: customer.phone || '',
            gst_number: customer.gst_number || '',
            address: customer.address || '',
            country_id: customer.country_id ? String(customer.country_id) : '',
            state_id: customer.state_id ? String(customer.state_id) : '',
            city_id: customer.city_id ? String(customer.city_id) : '',
            pincode: customer.pincode || '',
            status: customer.status || 'active'
          });

          const tasks = [];
          tasks.push(
            customer.country_id
              ? api.getStates({ country_id: customer.country_id })
              : Promise.resolve({ data: [] })
          );
          tasks.push(
            customer.state_id
              ? api.getCities({ state_id: customer.state_id })
              : Promise.resolve({ data: [] })
          );
          const [sRes, ctRes] = await Promise.all(tasks);
          setStates(sRes.data || []);
          setCities(ctRes.data || []);
        } else {
          setFormState(EMPTY_CUSTOMER);
          setStates([]);
          setCities([]);
        }
      } catch (err) {
        setErrorMsg('Failed to load location options: ' + err.message);
      }
    };

    init();
  }, [open, customer, initialCountries]);

  if (!open) return null;

  const handleCountryChange = async (countryId) => {
    setFormState((prev) => ({
      ...prev,
      country_id: countryId,
      state_id: '',
      city_id: ''
    }));
    setCities([]);
    if (!countryId) {
      setStates([]);
      return;
    }
    try {
      const sRes = await api.getStates({ country_id: countryId });
      setStates(sRes.data || []);
    } catch (err) {
      setStates([]);
    }
  };

  const handleStateChange = async (stateId) => {
    setFormState((prev) => ({
      ...prev,
      state_id: stateId,
      city_id: ''
    }));
    if (!stateId) {
      setCities([]);
      return;
    }
    try {
      const ctRes = await api.getCities({ state_id: stateId });
      setCities(ctRes.data || []);
    } catch (err) {
      setCities([]);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving) return;
    setErrorMsg('');

    if (
      !formState.company_name.trim() ||
      !formState.contact_person.trim() ||
      !formState.email.trim() ||
      !formState.phone.trim()
    ) {
      setErrorMsg('Company Name, Contact Person, Email, and Phone are required.');
      return;
    }

    setSaving(true);
    try {
      let res;
      if (isEdit) {
        res = await api.updateCustomer(customer.id, formState);
      } else {
        res = await api.createCustomer(formState);
      }
      if (onSaved) {
        onSaved(res.data?.customer || { id: res.data?.id || customer?.id, ...formState });
      }
      if (onClose) onClose();
    } catch (err) {
      setErrorMsg(err.message || 'Failed to save customer.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-slate-900/45 backdrop-blur-xs z-50 flex items-center justify-center p-3">
      <div className="bg-white rounded-lg max-w-lg w-full p-4 shadow-xl border border-slate-200 max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5 mb-3">
          <div className="flex items-center gap-2">
            <span className="h-7 w-7 rounded-md bg-slate-900 text-white flex items-center justify-center">
              <Building2 className="h-3.5 w-3.5" />
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 leading-tight">
                {isEdit ? 'Edit Customer Account' : 'Add New Customer'}
              </h2>
              <p className="text-[11px] text-slate-500">
                {isEdit
                  ? 'Update company contact, GST, and address details.'
                  : 'Create a customer master record for Leads, Quotations & Sales POs.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-slate-400 hover:text-slate-600 rounded hover:bg-slate-100"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {errorMsg && (
          <div className="mb-3 p-2.5 rounded-md bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Company Name <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. Apex Industrial Solutions Pvt Ltd"
                value={formState.company_name}
                onChange={(e) => setFormState({ ...formState, company_name: e.target.value })}
                className="w-full p-2 border border-slate-200 rounded-md focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Contact Person <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="e.g. David Miller"
                value={formState.contact_person}
                onChange={(e) => setFormState({ ...formState, contact_person: e.target.value })}
                className="w-full p-2 border border-slate-200 rounded-md focus:ring-1 focus:ring-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Email <span className="text-rose-600">*</span>
              </label>
              <input
                type="email"
                required
                placeholder="client@company.com"
                value={formState.email}
                onChange={(e) => setFormState({ ...formState, email: e.target.value })}
                className="w-full p-2 border border-slate-200 rounded-md focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">
                Phone <span className="text-rose-600">*</span>
              </label>
              <input
                type="text"
                required
                placeholder="+91 9876501234"
                value={formState.phone}
                onChange={(e) => setFormState({ ...formState, phone: e.target.value })}
                className="w-full p-2 border border-slate-200 rounded-md focus:ring-1 focus:ring-slate-900"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium text-slate-700 mb-1">GST / Tax #</label>
              <input
                type="text"
                placeholder="27AAACA1234A1Z5"
                value={formState.gst_number}
                onChange={(e) => setFormState({ ...formState, gst_number: e.target.value.toUpperCase() })}
                className="w-full p-2 border border-slate-200 rounded-md font-mono uppercase focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Pincode / ZIP</label>
              <input
                type="text"
                placeholder="400093"
                value={formState.pincode}
                onChange={(e) => setFormState({ ...formState, pincode: e.target.value })}
                className="w-full p-2 border border-slate-200 rounded-md focus:ring-1 focus:ring-slate-900"
              />
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">Status</label>
              <select
                value={formState.status}
                onChange={(e) => setFormState({ ...formState, status: e.target.value })}
                className="w-full p-2 border border-slate-200 rounded-md bg-white focus:ring-1 focus:ring-slate-900"
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium text-slate-700 mb-1">Country</label>
              <select
                value={formState.country_id}
                onChange={(e) => handleCountryChange(e.target.value)}
                className="w-full p-2 border border-slate-200 rounded-md bg-white"
              >
                <option value="">-- Select Country --</option>
                {countries.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">State</label>
              <select
                value={formState.state_id}
                disabled={!formState.country_id}
                onChange={(e) => handleStateChange(e.target.value)}
                className="w-full p-2 border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-400"
              >
                <option value="">-- Select State --</option>
                {states.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">City</label>
              <select
                value={formState.city_id}
                disabled={!formState.state_id}
                onChange={(e) => setFormState({ ...formState, city_id: e.target.value })}
                className="w-full p-2 border border-slate-200 rounded-md bg-white disabled:bg-slate-50 disabled:text-slate-400"
              >
                <option value="">-- Select City --</option>
                {cities.map((ct) => (
                  <option key={ct.id} value={ct.id}>
                    {ct.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block font-medium text-slate-700 mb-1">Street Address</label>
            <textarea
              rows="2"
              placeholder="Plot / Building, Street, Industrial Area..."
              value={formState.address}
              onChange={(e) => setFormState({ ...formState, address: e.target.value })}
              className="w-full p-2 border border-slate-200 rounded-md resize-y focus:ring-1 focus:ring-slate-900"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2.5 border-t border-slate-100">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-8 px-3 border border-slate-200 text-slate-600 rounded-md font-medium hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="h-8 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-md font-medium disabled:opacity-60"
            >
              {saving ? 'Saving...' : isEdit ? 'Update Customer' : 'Create Customer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
