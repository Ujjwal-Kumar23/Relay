import { configureStore, createSlice } from '@reduxjs/toolkit'

const account = createSlice({
  name: 'account', initialState: { user: null, loading: true },
  reducers: {
    setUser(state, action) { state.user = action.payload; state.loading = false },
  },
})

export const { setUser } = account.actions
export const store = configureStore({ reducer: { account: account.reducer } })
