import { Braces, SquareMousePointer, Table2 } from 'lucide-react'

import { useT } from '../../i18n'
import type { DatasetProfile } from '../../journal/types'

import { TableOutput } from '../outputs/TableOutput'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '../ui'
import { DataSelector, type SelectProps } from './DataSelector'
import { useFill } from './fill'
import { JsonStructure } from './JsonStructure'

type Props = {
  profile: DatasetProfile
  /** Named column / value blocks of the journal (or lab); enables the Select tab (editor only). */
  select?: SelectProps
}

/** The loaded data as it is: a table preview, the JSON structure and the Select tab. No analysis. */
export function InspectionPanel({ profile, select }: Props) {
  const t = useT()
  const fill = useFill()
  // With a set height, the open tab takes the remaining height and its content stretches.
  const content = fill ? 'min-h-0 flex-1 overflow-auto data-[state=active]:flex data-[state=active]:flex-col' : undefined

  return (
    <Tabs defaultValue="preview" className={fill ? 'flex min-h-0 flex-1 flex-col' : undefined}>
      <TabsList>
        <TabsTrigger value="preview">
          <Table2 /> {t.inspect.tabs.preview}
        </TabsTrigger>
        {profile.json && (
          <TabsTrigger value="structure">
            <Braces /> {t.inspect.tabs.structure}
          </TabsTrigger>
        )}
        {select && (
          <TabsTrigger value="select">
            <SquareMousePointer /> {t.inspect.tabs.select}
          </TabsTrigger>
        )}
      </TabsList>

      <TabsContent value="preview" className={content}>
        <TableOutput columns={profile.columns.map(({ name, kind }) => ({ name, kind }))} rows={profile.preview} totalRows={profile.rows} fill={fill} />
      </TabsContent>

      {profile.json && (
        <TabsContent value="structure" className={content}>
          <JsonStructure info={profile.json} columns={profile.columns.map((column) => column.name)} />
        </TabsContent>
      )}

      {select && (
        <TabsContent value="select" className={content}>
          <DataSelector profile={profile} {...select} />
        </TabsContent>
      )}
    </Tabs>
  )
}
