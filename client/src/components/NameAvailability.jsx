import { nameTaken } from '../../../shared/user-name.mjs'

const messages = {
  available: 'Name is available',
  taken: nameTaken,
  checking: 'Checking name availability…',
  error: 'Unable to check name availability. Edit the name to try again.',
}

export function NameAvailability({ status, id = 'name-availability' }) {
  return <small id={id} hidden={!status} className={status === 'taken' || status === 'error' ? 'error' : 'muted'}
    role="status">{messages[status]}</small>
}
