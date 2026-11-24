/** The small part of the content pack needed before a player opens a match. */
export type MenuCatalog = {
  readonly bots: readonly {
    readonly definition: string;
    readonly generation: number;
    readonly id: string;
    readonly label: string;
  }[];
  readonly maps: readonly { readonly id: string; readonly name: string }[];
};

/** Projects the build's bot definitions and map names into the static page props. */
export const menuCatalog = (content: {
  readonly bots: Readonly<
    Record<
      string,
      {
        readonly generation: number;
        readonly name: string;
        readonly shapePath: string;
      }
    >
  >;
  readonly maps: Readonly<Record<string, { readonly nameKey: string }>>;
}): MenuCatalog => ({
  bots: Object.entries(content.bots).map(([definition, bot]) => ({
    definition,
    generation: bot.generation,
    id: bot.shapePath.split('/').filter(Boolean).at(-1) ?? '',
    label: bot.name
  })),
  maps: Object.entries(content.maps).map(([id, map]) => ({
    id,
    name: map.nameKey
      .replace(/^Map_|_name$/gu, '')
      .replace(/([a-z])([A-Z])/gu, '$1 $2')
  }))
});
