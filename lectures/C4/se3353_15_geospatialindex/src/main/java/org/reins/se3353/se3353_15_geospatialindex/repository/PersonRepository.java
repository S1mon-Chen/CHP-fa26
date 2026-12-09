package org.reins.se3353.se3353_15_geospatialindex.repository;

import java.util.List;

import org.reins.se3353.se3353_15_geospatialindex.entity.Personprops;
import org.springframework.data.geo.Distance;
import org.springframework.data.geo.Point;
import org.springframework.data.mongodb.repository.MongoRepository;
import org.springframework.data.mongodb.repository.Query;
import org.springframework.data.repository.query.Param;

public interface PersonRepository extends MongoRepository<Personprops, String> {

    List<Personprops> findByLastName(@Param("name") String name);
    List<Personprops> findByFirstName(@Param("name") String name);

    List<Personprops> findByPropertiesNear(Point location, Distance distance);

    @Query(value="{ 'firstName' : ?0, 'lastName' : ?1}", fields="{ 'firstName' : 1, 'lastName' : 1}")
    List<Personprops> findByFirstNameAndLastName(String firstname, String lastname);

    @Query(value="{'properties' : {'$nearSphere' : ?0, '$maxDistance' : ?1}}")
    List<Personprops> findByPropertiesRange(Point location, double distance);
}
