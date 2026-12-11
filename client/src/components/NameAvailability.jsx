import { nameTaken } from '../../../shared/user-name.mjs'

const messages = {
  available: 'Name is available',
  taken: nameTaken,
  checking: 'Checking name availability…',
  error: 'Unable to check name availability. Edit the name to try again.',
}

export function NameAvailability({ status }) {
  return <small id="name-availability" hidden={!status} className={status === 'taken' || status === 'error' ? 'error' : 'muted'}
    role="status">{messages[status]}</small>
}
