import { Search } from 'lucide-react'

export function SearchField({ inputRef, value, onChange, label, ...props }) {
  return <>
    <Search size={17} aria-hidden="true" />
    <input ref={inputRef} type="search" value={value} onChange={event => onChange(event.target.value)}
      aria-label={label} placeholder={label} {...props} />
  </>
}
