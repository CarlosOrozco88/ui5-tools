import { XMLParser } from 'fast-xml-parser';

/**
 * TypeScript types from OData metadata (EDMX), typed as the UI5 OData models deliver the data (not as the raw
 * JSON of the wire): e.g. the OData V2 model converts Edm.DateTime to Date and wraps expanded to-many navigations in
 * `{ results: [] }`. Naming follows odata2ts (the community generator): original property names, `T | null` for
 * nullable properties, `<Entity>Id`, `Editable<Entity>` and `<FunctionImport>Params`.
 *
 * Pure module (no VS Code API), so it can be tested on its own.
 */

export type ODataVersion = '2.0' | '4.0';

export interface EdmProperty {
  name: string;
  /** qualified type, e.g. Edm.String, MY_SRV.CT_ADDRESS or Collection(Edm.String) */
  type: string;
  nullable: boolean;
  label?: string;
}

export interface EdmNavigation {
  name: string;
  /** qualified target entity type */
  target: string;
  toMany: boolean;
  nullable: boolean;
}

export interface EdmStructuredType {
  kind: 'entity' | 'complex';
  name: string;
  schema: string;
  key: string[];
  properties: EdmProperty[];
  navigations: EdmNavigation[];
  baseType?: string;
  label?: string;
}

export interface EdmEnumType {
  name: string;
  schema: string;
  members: string[];
}

export interface EdmEntitySet {
  name: string;
  entityType: string;
}

export interface EdmFunctionImport {
  name: string;
  parameters: EdmProperty[];
  /** qualified return type, Collection(...) for collections */
  returnType?: string;
  httpMethod?: string;
}

export interface ODataServiceModel {
  version: ODataVersion;
  schemas: string[];
  structuredTypes: EdmStructuredType[];
  enumTypes: EdmEnumType[];
  entitySets: EdmEntitySet[];
  functionImports: EdmFunctionImport[];
}

const ARRAY_TAGS = new Set([
  'Schema',
  'EntityType',
  'ComplexType',
  'EnumType',
  'Member',
  'Property',
  'NavigationProperty',
  'PropertyRef',
  'Association',
  'End',
  'EntityContainer',
  'EntitySet',
  'FunctionImport',
  'ActionImport',
  'Function',
  'Action',
  'Parameter',
  'Annotation',
  'Singleton',
]);

function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined || value === null) {
    return [];
  }
  return Array.isArray(value) ? value : [value];
}

/** Local name of a qualified name (Namespace.Name or Alias.Name) */
function localName(sQualified: string) {
  return sQualified.slice(sQualified.lastIndexOf('.') + 1);
}

function unwrapCollection(sType: string): { type: string; collection: boolean } {
  const aMatch = sType.match(/^Collection\((.*)\)$/);
  return aMatch ? { type: aMatch[1], collection: true } : { type: sType, collection: false };
}

/** Inline V4 annotation Common.Label (or any *.Label term) */
function inlineLabel(oNode: any): string | undefined {
  const oAnnotation = asArray(oNode?.Annotation).find((a: any) => /(^|\.)Label$/.test(a?.['@_Term'] ?? ''));
  return oAnnotation?.['@_String'];
}

/**
 * Parses an EDMX document (OData V2 or V4)
 */
export function parseMetadata(sXml: string): ODataServiceModel {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    // edmx:, m:, sap: prefixes of tags and attributes (sap:label -> label)
    removeNSPrefix: true,
    isArray: (sName) => ARRAY_TAGS.has(sName),
    parseAttributeValue: false,
  });
  const oDoc = parser.parse(sXml);
  const oEdmx = oDoc?.Edmx;
  if (!oEdmx?.DataServices) {
    throw new Error('Not an OData metadata document (edmx:Edmx/edmx:DataServices not found)');
  }
  const version: ODataVersion = String(oEdmx['@_Version'] ?? '').startsWith('4') ? '4.0' : '2.0';
  const aSchemas = asArray<any>(oEdmx.DataServices.Schema);

  // V2 associations: Namespace.Name -> ends by role
  const mAssociations: Map<string, Map<string, { type: string; multiplicity: string }>> = new Map();
  for (const oSchema of aSchemas) {
    for (const oAssociation of asArray<any>(oSchema.Association)) {
      const mEnds = new Map();
      for (const oEnd of asArray<any>(oAssociation.End)) {
        mEnds.set(oEnd['@_Role'], { type: oEnd['@_Type'], multiplicity: oEnd['@_Multiplicity'] });
      }
      for (const sPrefix of [oSchema['@_Namespace'], oSchema['@_Alias']].filter(Boolean)) {
        mAssociations.set(`${sPrefix}.${oAssociation['@_Name']}`, mEnds);
      }
    }
  }

  const parseProperty = (oProperty: any): EdmProperty => ({
    name: oProperty['@_Name'],
    type: oProperty['@_Type'],
    nullable: oProperty['@_Nullable'] !== 'false',
    label: oProperty['@_label'] ?? inlineLabel(oProperty),
  });

  const model: ODataServiceModel = {
    version,
    schemas: aSchemas.map((s) => s['@_Namespace']),
    structuredTypes: [],
    enumTypes: [],
    entitySets: [],
    functionImports: [],
  };

  for (const oSchema of aSchemas) {
    const sSchema = oSchema['@_Namespace'];
    for (const [sTag, kind] of [
      ['EntityType', 'entity'],
      ['ComplexType', 'complex'],
    ] as const) {
      for (const oType of asArray<any>(oSchema[sTag])) {
        const navigations: EdmNavigation[] = asArray<any>(oType.NavigationProperty).map((oNav) => {
          if (version === '4.0') {
            const { type, collection } = unwrapCollection(oNav['@_Type']);
            return { name: oNav['@_Name'], target: type, toMany: collection, nullable: oNav['@_Nullable'] !== 'false' };
          }
          const oEnd = mAssociations.get(oNav['@_Relationship'])?.get(oNav['@_ToRole']);
          return {
            name: oNav['@_Name'],
            target: oEnd?.type ?? '',
            toMany: oEnd?.multiplicity === '*',
            nullable: oEnd?.multiplicity !== '1',
          };
        });
        model.structuredTypes.push({
          kind,
          name: oType['@_Name'],
          schema: sSchema,
          key: asArray<any>(oType.Key?.PropertyRef).map((r) => r['@_Name']),
          properties: asArray<any>(oType.Property).map(parseProperty),
          navigations,
          baseType: oType['@_BaseType'],
          label: oType['@_label'] ?? inlineLabel(oType),
        });
      }
    }
    for (const oEnum of asArray<any>(oSchema.EnumType)) {
      model.enumTypes.push({
        name: oEnum['@_Name'],
        schema: sSchema,
        members: asArray<any>(oEnum.Member).map((m) => m['@_Name']),
      });
    }

    for (const oContainer of asArray<any>(oSchema.EntityContainer)) {
      for (const oSet of asArray<any>(oContainer.EntitySet)) {
        model.entitySets.push({ name: oSet['@_Name'], entityType: oSet['@_EntityType'] });
      }
      // V2 function imports
      for (const oImport of asArray<any>(oContainer.FunctionImport).filter((f) => !f['@_Function'])) {
        model.functionImports.push({
          name: oImport['@_Name'],
          parameters: asArray<any>(oImport.Parameter).map(parseProperty),
          returnType: oImport['@_ReturnType'],
          httpMethod: oImport['@_HttpMethod'],
        });
      }
    }
  }

  // V4 unbound actions/functions exposed by the container (imports)
  if (version === '4.0') {
    const mOperations: Map<string, any> = new Map();
    for (const oSchema of aSchemas) {
      for (const oOperation of [...asArray<any>(oSchema.Action), ...asArray<any>(oSchema.Function)]) {
        if (oOperation['@_IsBound'] !== 'true') {
          mOperations.set(`${oSchema['@_Namespace']}.${oOperation['@_Name']}`, oOperation);
        }
      }
    }
    for (const oSchema of aSchemas) {
      for (const oContainer of asArray<any>(oSchema.EntityContainer)) {
        for (const oImport of [...asArray<any>(oContainer.ActionImport), ...asArray<any>(oContainer.FunctionImport)]) {
          const sOperation = oImport['@_Action'] ?? oImport['@_Function'];
          const oOperation = mOperations.get(sOperation);
          model.functionImports.push({
            name: oImport['@_Name'],
            parameters: asArray<any>(oOperation?.Parameter).map(parseProperty),
            returnType: oOperation?.ReturnType?.['@_Type'],
          });
        }
      }
    }
  }
  return model;
}

const V2_TYPES: Record<string, string> = {
  'Edm.String': 'string',
  'Edm.Guid': 'string',
  'Edm.Decimal': 'string',
  'Edm.Int64': 'string',
  'Edm.Binary': 'string',
  'Edm.Int16': 'number',
  'Edm.Int32': 'number',
  'Edm.Byte': 'number',
  'Edm.SByte': 'number',
  'Edm.Double': 'number',
  'Edm.Single': 'number',
  'Edm.Boolean': 'boolean',
  // the OData V2 model converts dates to Date objects and Edm.Time to { ms, __edmType }
  'Edm.DateTime': 'Date',
  'Edm.DateTimeOffset': 'Date',
  'Edm.Time': "{ ms: number; __edmType: 'Edm.Time' }",
};

const V4_TYPES: Record<string, string> = {
  'Edm.String': 'string',
  'Edm.Guid': 'string',
  'Edm.Decimal': 'string',
  'Edm.Int64': 'string',
  'Edm.Binary': 'string',
  'Edm.Stream': 'string',
  'Edm.Int16': 'number',
  'Edm.Int32': 'number',
  'Edm.Byte': 'number',
  'Edm.SByte': 'number',
  'Edm.Double': 'number',
  'Edm.Single': 'number',
  'Edm.Boolean': 'boolean',
  // the OData V4 model keeps the JSON string values
  'Edm.Date': 'string',
  'Edm.DateTimeOffset': 'string',
  'Edm.TimeOfDay': 'string',
  'Edm.Duration': 'string',
};

const RESERVED = new Set(
  'break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with as implements interface let package private protected public static yield any boolean number string symbol type from of'.split(
    ' '
  )
);

/** Valid TypeScript identifier (for the namespace and type names) */
export function toIdentifier(sName: string) {
  let sIdentifier = sName.replace(/[^A-Za-z0-9_$]/g, '_');
  if (/^[0-9]/.test(sIdentifier)) {
    sIdentifier = `_${sIdentifier}`;
  }
  return RESERVED.has(sIdentifier) ? `${sIdentifier}_` : sIdentifier;
}

function propertyKey(sName: string) {
  return /^[A-Za-z_$][A-Za-z0-9_$]*$/.test(sName) ? sName : `'${sName.replace(/'/g, "\\'")}'`;
}

function docComment(aLines: Array<string | undefined>, sIndent: string) {
  const aText = aLines.filter((l): l is string => !!l).map((l) => l.replace(/\*\//g, '* /'));
  if (!aText.length) {
    return '';
  }
  if (aText.length === 1) {
    return `${sIndent}/** ${aText[0]} */\n`;
  }
  return `${sIndent}/**\n${aText.map((l) => `${sIndent} * ${l}`).join('\n')}\n${sIndent} */\n`;
}

export interface GenerateOptions {
  /** name of the global namespace, e.g. the service name */
  namespace: string;
  /** service name and URL, for the header */
  serviceName?: string;
  serviceUri?: string;
}

/**
 * Generates a declaration file with a global namespace (no imports needed) for the service
 */
export function generateTypes(model: ODataServiceModel, options: GenerateOptions): string {
  const sNamespace = toIdentifier(options.namespace);
  const mTypes = model.version === '4.0' ? V4_TYPES : V2_TYPES;

  // qualified name (namespace or alias) -> TS type name; local names win unless they collide between schemas
  const aNamed = [
    ...model.structuredTypes.map((t) => ({ name: t.name, schema: t.schema })),
    ...model.enumTypes.map((t) => ({ name: t.name, schema: t.schema })),
  ];
  const mCount: Map<string, number> = new Map();
  aNamed.forEach(({ name }) => mCount.set(name, (mCount.get(name) ?? 0) + 1));
  const mTypeNames: Map<string, string> = new Map();
  for (const { name, schema } of aNamed) {
    const sTsName = toIdentifier((mCount.get(name) ?? 0) > 1 ? `${schema}_${name}` : name);
    mTypeNames.set(`${schema}.${name}`, sTsName);
  }
  const resolveNamed = (sQualified: string) => {
    const sDirect = mTypeNames.get(sQualified);
    if (sDirect) {
      return sDirect;
    }
    // alias-qualified or unknown schema: by local name if unique
    const sLocal = localName(sQualified);
    const aMatches = [...mTypeNames.entries()].filter(([q]) => localName(q) === sLocal);
    return aMatches.length === 1 ? aMatches[0][1] : undefined;
  };
  const sDate = mTypeNames.has('Date') || [...mTypeNames.values()].includes('Date') ? 'globalThis.Date' : 'Date';

  const tsType = (sEdmType: string | undefined): string => {
    if (!sEdmType) {
      return 'void';
    }
    const { type, collection } = unwrapCollection(sEdmType);
    let sTs = mTypes[type] ?? resolveNamed(type);
    if (sTs === 'Date') {
      sTs = sDate;
    }
    if (!sTs) {
      sTs = type.startsWith('Edm.Geo') ? 'object' : 'unknown';
    }
    if (!collection) {
      return sTs;
    }
    return model.version === '2.0' ? `{ results: Array<${sTs}> }` : `Array<${sTs}>`;
  };
  const nullable = (sType: string, bNullable: boolean) => (bNullable ? `${sType} | null` : sType);

  const aOut: string[] = [];
  aOut.push('/* eslint-disable */');
  aOut.push('// Generated by ui5-tools from the OData metadata: do not edit, it is overwritten on every update.');
  if (options.serviceName || options.serviceUri) {
    aOut.push(`// Service: ${[options.serviceName, options.serviceUri].filter(Boolean).join(' ')}`);
  }
  aOut.push(
    `// OData ${model.version}, types as delivered by the UI5 OData ${model.version === '2.0' ? 'V2' : 'V4'} model`
  );
  aOut.push('');
  aOut.push(`declare namespace ${sNamespace} {`);

  const sIndent = '  ';
  for (const oEnum of model.enumTypes) {
    const sName = mTypeNames.get(`${oEnum.schema}.${oEnum.name}`) as string;
    const sMembers = oEnum.members.map((m) => `'${m}'`).join(' | ') || 'string';
    aOut.push(`${sIndent}type ${sName} = ${sMembers};`);
    aOut.push('');
  }

  for (const oType of model.structuredTypes) {
    const sName = mTypeNames.get(`${oType.schema}.${oType.name}`) as string;
    const sBase = oType.baseType ? resolveNamed(oType.baseType) : undefined;
    aOut.push(
      docComment(
        [
          oType.label,
          oType.kind === 'entity'
            ? `Entity type ${oType.schema}.${oType.name}`
            : `Complex type ${oType.schema}.${oType.name}`,
        ],
        sIndent
      ).trimEnd()
    );
    aOut.push(`${sIndent}interface ${sName}${sBase ? ` extends ${sBase}` : ''} {`);
    for (const oProperty of oType.properties) {
      const bKey = oType.key.includes(oProperty.name);
      const sComment = docComment([oProperty.label, bKey ? 'Key property' : undefined, oProperty.type], sIndent + '  ');
      aOut.push(
        `${sComment}${sIndent}  ${propertyKey(oProperty.name)}: ${nullable(tsType(oProperty.type), oProperty.nullable && !bKey)};`
      );
    }
    for (const oNav of oType.navigations) {
      const sTarget = resolveNamed(oNav.target) ?? 'unknown';
      let sNavType: string;
      if (oNav.toMany) {
        sNavType = model.version === '2.0' ? `{ results: Array<${sTarget}> }` : `Array<${sTarget}>`;
      } else {
        sNavType = model.version === '4.0' && oNav.nullable ? `${sTarget} | null` : sTarget;
      }
      const sComment = docComment(['Navigation property (only with $expand)'], sIndent + '  ');
      aOut.push(`${sComment}${sIndent}  ${propertyKey(oNav.name)}?: ${sNavType};`);
    }
    aOut.push(`${sIndent}}`);

    if (oType.kind === 'entity' && oType.key.length) {
      aOut.push(`${sIndent}/** Key of ${sName} */`);
      aOut.push(`${sIndent}type ${sName}Id = Pick<${sName}, ${oType.key.map((k) => `'${k}'`).join(' | ')}>;`);
    }
    // create/update payload: every property optional, navigations for deep inserts
    const aEditable: string[] = [];
    for (const oProperty of oType.properties) {
      const { type } = unwrapCollection(oProperty.type);
      const oComplex = model.structuredTypes.find((t) => t.kind === 'complex' && `${t.schema}.${t.name}` === type);
      const sEditableType = oComplex
        ? `Editable${mTypeNames.get(`${oComplex.schema}.${oComplex.name}`)}`
        : tsType(oProperty.type);
      aEditable.push(`${sIndent}  ${propertyKey(oProperty.name)}?: ${nullable(sEditableType, oProperty.nullable)};`);
    }
    for (const oNav of oType.navigations) {
      const sTarget = resolveNamed(oNav.target);
      if (sTarget) {
        aEditable.push(
          `${sIndent}  ${propertyKey(oNav.name)}?: ${oNav.toMany ? `Array<Editable${sTarget}>` : `Editable${sTarget}`};`
        );
      }
    }
    aOut.push(`${sIndent}/** Payload to create or update ${sName} (deep inserts through the navigation properties) */`);
    aOut.push(`${sIndent}interface Editable${sName} {`);
    aOut.push(...aEditable);
    aOut.push(`${sIndent}}`);
    aOut.push('');
  }

  for (const oImport of model.functionImports) {
    const sName = toIdentifier(oImport.name);
    aOut.push(
      docComment(
        [
          `Parameters of ${oImport.name}${oImport.httpMethod ? ` (${oImport.httpMethod})` : ''}`,
          `Returns ${oImport.returnType ?? 'nothing'}`,
        ],
        sIndent
      ).trimEnd()
    );
    aOut.push(`${sIndent}interface ${sName}Params {`);
    for (const oParameter of oImport.parameters) {
      const sOptional = oParameter.nullable ? '?' : '';
      aOut.push(
        `${sIndent}  ${propertyKey(oParameter.name)}${sOptional}: ${nullable(tsType(oParameter.type), oParameter.nullable)};`
      );
    }
    aOut.push(`${sIndent}}`);
    aOut.push('');
  }

  aOut.push(`${sIndent}/** Entity sets by path, e.g. read<${sNamespace}.EntitySets['/Set']> */`);
  aOut.push(`${sIndent}interface EntitySets {`);
  for (const oSet of model.entitySets) {
    aOut.push(`${sIndent}  '/${oSet.name}': ${resolveNamed(oSet.entityType) ?? 'unknown'};`);
  }
  aOut.push(`${sIndent}}`);
  aOut.push('');
  aOut.push(`${sIndent}/** Function imports by path: parameters and return type */`);
  aOut.push(`${sIndent}interface FunctionImports {`);
  for (const oImport of model.functionImports) {
    aOut.push(
      `${sIndent}  '/${oImport.name}': { params: ${toIdentifier(oImport.name)}Params; return: ${tsType(oImport.returnType)} };`
    );
  }
  aOut.push(`${sIndent}}`);
  aOut.push('}');
  aOut.push('');
  return aOut.join('\n');
}

/**
 * Human readable differences between two versions of a service metadata
 */
export function diffModels(oldModel: ODataServiceModel | undefined, newModel: ODataServiceModel): string[] {
  if (!oldModel) {
    return [
      `${newModel.structuredTypes.filter((t) => t.kind === 'entity').length} entity types, ${newModel.entitySets.length} entity sets, ${newModel.functionImports.length} function imports`,
    ];
  }
  const aChanges: string[] = [];
  const key = (t: EdmStructuredType) => `${t.kind === 'entity' ? 'Entity' : 'Complex type'} ${t.name}`;
  const mOld = new Map(oldModel.structuredTypes.map((t) => [key(t), t]));
  const mNew = new Map(newModel.structuredTypes.map((t) => [key(t), t]));
  for (const [sKey, oType] of mNew) {
    const oOld = mOld.get(sKey);
    if (!oOld) {
      aChanges.push(`+ ${sKey}`);
      continue;
    }
    const mOldProps = new Map(
      [...oOld.properties, ...oOld.navigations.map((n) => ({ name: n.name, type: n.target }))].map((p) => [
        p.name,
        p.type,
      ])
    );
    const mNewProps = new Map(
      [...oType.properties, ...oType.navigations.map((n) => ({ name: n.name, type: n.target }))].map((p) => [
        p.name,
        p.type,
      ])
    );
    for (const [sProp, sType] of mNewProps) {
      if (!mOldProps.has(sProp)) {
        aChanges.push(`+ ${sKey}.${sProp}`);
      } else if (mOldProps.get(sProp) !== sType) {
        aChanges.push(`~ ${sKey}.${sProp}: ${mOldProps.get(sProp)} -> ${sType}`);
      }
    }
    for (const sProp of mOldProps.keys()) {
      if (!mNewProps.has(sProp)) {
        aChanges.push(`- ${sKey}.${sProp}`);
      }
    }
  }
  for (const sKey of mOld.keys()) {
    if (!mNew.has(sKey)) {
      aChanges.push(`- ${sKey}`);
    }
  }
  const aOldSets = new Set(oldModel.entitySets.map((s) => s.name));
  const aNewSets = new Set(newModel.entitySets.map((s) => s.name));
  aNewSets.forEach((s) => !aOldSets.has(s) && aChanges.push(`+ Entity set ${s}`));
  aOldSets.forEach((s) => !aNewSets.has(s) && aChanges.push(`- Entity set ${s}`));
  const aOldImports = new Set(oldModel.functionImports.map((f) => f.name));
  const aNewImports = new Set(newModel.functionImports.map((f) => f.name));
  aNewImports.forEach((f) => !aOldImports.has(f) && aChanges.push(`+ Function import ${f}`));
  aOldImports.forEach((f) => !aNewImports.has(f) && aChanges.push(`- Function import ${f}`));
  return aChanges;
}
