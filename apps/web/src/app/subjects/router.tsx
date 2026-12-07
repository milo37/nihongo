import { lazy } from 'react'
import type { RouteObject } from 'react-router'

const SubjectsPage = lazy(() =>
  import('@app/operations/page').then((module) => ({
    default: module.SubjectsPage
  }))
)

// #1268: the subjects page, open to everyone.
export const subjectsRoutes: RouteObject[] = [
  { path: 'subjects', element: <SubjectsPage /> }
]
